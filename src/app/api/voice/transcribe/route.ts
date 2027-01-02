import { noStoreJson as json, safeApiError } from '@/lib/api/http';
import { getDesktopOrSessionOwner } from '@/lib/supabase/desktop-auth';

const MAX_AUDIO_BYTES = 12_000_000; // 12 MB (~10+ min 16kHz mono AAC/Opus)

export interface VoiceProposal {
  transcript: string;
  provider: 'groq' | 'deepgram';
  journalBullets: string[];
  proposedTasks: Array<{ title: string; checked: boolean }>;
  proposedDecisions: string[];
}

function splitVoiceTranscriptIntoProposals(
  transcript: string,
  provider: 'groq' | 'deepgram',
): VoiceProposal {
  const sentences = transcript
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);

  const journalBullets: string[] = [];
  const proposedTasks: Array<{ title: string; checked: boolean }> = [];
  const proposedDecisions: string[] = [];

  for (const sentence of sentences) {
    const lower = sentence.toLowerCase();
    if (
      /^(?:todo|task|remind me to|i need to|need to|gotta|must|remember to|don't forget to)\b/.test(lower)
    ) {
      const cleaned = sentence
        .replace(/^(?:todo:?|task:?|remind me to|i need to|need to|gotta|must|remember to|don't forget to)\s+/i, '')
        .replace(/[.!?]+$/, '')
        .trim();
      if (cleaned.length >= 3) {
        proposedTasks.push({ title: cleaned.slice(0, 180), checked: false });
        continue;
      }
    }
    if (/\b(decided to|decision:|i'm going to switch|we decided|i will commit to)\b/i.test(lower)) {
      proposedDecisions.push(sentence.slice(0, 220));
    }
    journalBullets.push(sentence.slice(0, 260));
  }

  return {
    transcript,
    provider,
    journalBullets: journalBullets.slice(0, 8),
    proposedTasks: proposedTasks.slice(0, 6),
    proposedDecisions: proposedDecisions.slice(0, 3),
  };
}

/**
 * Intel-safe Cloud STT Voice Brain-Dump endpoint.
 * Prefers Groq `whisper-large-v3-turbo` (~$0.04/hr) with Deepgram `nova-3` fallback.
 * Degrades cleanly (503) if neither server API key is configured.
 */
export async function POST(request: Request) {
  const auth = await getDesktopOrSessionOwner(request);
  if (!auth.user) {
    return json({ error: auth.error }, auth.status);
  }

  const groqKey = process.env.GROQ_API_KEY?.trim();
  const deepgramKey = process.env.DEEPGRAM_API_KEY?.trim();
  if (!groqKey && !deepgramKey) {
    return json(
      {
        error: 'Voice transcription is not configured (set GROQ_API_KEY or DEEPGRAM_API_KEY on server).',
        code: 'voice_unconfigured',
      },
      503,
    );
  }

  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return json({ error: 'Audio file is required.' }, 400);
    }
    if (file.size <= 0 || file.size > MAX_AUDIO_BYTES) {
      return json({ error: 'Audio file must be between 1 B and 12 MB.' }, 413);
    }

    if (groqKey) {
      const upstream = new FormData();
      upstream.append('file', file, file.name || 'voice.m4a');
      upstream.append('model', 'whisper-large-v3-turbo');
      upstream.append('language', 'en');
      upstream.append('response_format', 'json');

      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey}` },
        body: upstream,
      });
      if (!res.ok) {
        return json({ error: 'Groq transcription request failed.' }, 502);
      }
      const data = (await res.json()) as { text?: string };
      const text = (data.text ?? '').trim();
      if (!text) return json({ error: 'No speech detected.' }, 422);
      return json({ ok: true, ...splitVoiceTranscriptIntoProposals(text, 'groq') });
    }

    // Fallback: Deepgram Nova-3 pre-recorded endpoint
    const audioBuf = await file.arrayBuffer();
    const res = await fetch(
      'https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Token ${deepgramKey}`,
          'Content-Type': file.type || 'audio/mp4',
        },
        body: audioBuf,
      },
    );
    if (!res.ok) {
      return json({ error: 'Deepgram transcription request failed.' }, 502);
    }
    const dg = (await res.json()) as {
      results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> };
    };
    const text = (dg.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '').trim();
    if (!text) return json({ error: 'No speech detected.' }, 422);
    return json({ ok: true, ...splitVoiceTranscriptIntoProposals(text, 'deepgram') });
  } catch (err) {
    return safeApiError(err, 'Could not transcribe voice note.', {
      status: 500,
      context: 'voice/transcribe:POST',
    });
  }
}
