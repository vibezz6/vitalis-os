import SwiftUI

extension MenuBarPopoverView {
    // MARK: - Capture

    var captureTab: some View {
        VStack(alignment: .leading, spacing: 8) {
            snapLauncherCards
            recentSnapsSection
            todaysQuickNotesSection
            scratchpadSection
        }
    }

    private var snapLauncherCards: some View {
        HStack(spacing: 8) {
            snapLauncherCard(
                title: "Snap Region",
                keycap: "⌘⇧R",
                detail: "Screenshot + quick note + local OCR"
            ) {
                onCommand(.captureSnapRegion(targetAppPID: nil))
            }
            snapLauncherCard(
                title: "Snap Window",
                keycap: "⌘⇧V",
                detail: "Front window + quick note + local OCR"
            ) {
                onCommand(.captureSnapWindow(targetAppPID: nil))
            }
        }
    }

    private func snapLauncherCard(
        title: String,
        keycap: String,
        detail: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(ObsidianTokens.primaryText)
                    Spacer(minLength: 0)
                    ObsidianKeycap(keycap)
                }
                Text(detail)
                    .font(.system(size: 11))
                    .foregroundStyle(ObsidianTokens.mutedText)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(10)
            .frame(maxWidth: .infinity, minHeight: 72, alignment: .topLeading)
        }
        .buttonStyle(ObsidianRowButtonStyle())
    }

    private var recentSnapsSection: some View {
        let snaps = Array(model.recentSnaps.prefix(8))
        return CompactCard {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Recent Snaps")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    Spacer(minLength: 0)
                    Button("View All →") {
                        onCommand(.openMainWindow(path: "/journal?view=snaps"))
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(ObsidianTokens.secondaryText)
                }
                if snaps.isEmpty {
                    Text("No snaps yet. ⌘⇧R captures a region.")
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.mutedText)
                } else {
                    ForEach(snaps) { snap in
                        recentSnapRow(snap)
                    }
                }
                HStack(spacing: 12) {
                    Button("Open in Journal") {
                        onCommand(.openMainWindow(path: "/journal?view=snaps"))
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.secondaryText)
                    Spacer(minLength: 0)
                    Button("Open Folder") { onCommand(.openSnapsFolder) }
                        .buttonStyle(.plain)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                }
            }
        }
    }

    private func recentSnapRow(_ snap: SnapIndexEntry) -> some View {
        let excerpt = snapExcerpt(snap)
        return VStack(alignment: .leading, spacing: 4) {
            Button {
                onCommand(.openSnapInApp(id: snap.id, dayDate: snap.dayDate))
            } label: {
                HStack(alignment: .center, spacing: 8) {
                    thumbnailView(for: snap.id)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(excerpt)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(ObsidianTokens.primaryText)
                            .lineLimit(1)
                        Text("\(snap.sourceApp) · \(snapTimeLabel(snap.createdAt))")
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.mutedText)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    Text("View")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(ObsidianTokens.secondaryText)
                }
                .padding(.vertical, 2)
                .padding(.horizontal, 4)
            }
            .buttonStyle(ObsidianRowButtonStyle())
            .help("Open screenshot inside MalexOS")

            HStack(spacing: 10) {
                snapAction("Copy Img") { onCommand(.copySnapImage(id: snap.id)) }
                snapAction("Copy Text") { onCommand(.copySnapText(id: snap.id)) }
                snapAction("Finder") { onCommand(.revealSnap(id: snap.id)) }
                Spacer(minLength: 0)
                snapAction("Delete") { onCommand(.deleteSnap(id: snap.id)) }
            }
            .padding(.leading, 68)
            .padding(.trailing, 4)
        }
        .padding(.vertical, 2)
    }

    private func thumbnailView(for id: String) -> some View {
        Group {
            if let image = snapThumbnails[id] {
                Image(nsImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
            } else {
                ObsidianTokens.surfaceContainer
            }
        }
        .frame(width: 56, height: 36)
        .clipShape(RoundedRectangle(cornerRadius: 4))
        .overlay(
            RoundedRectangle(cornerRadius: 4)
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
        )
    }

    private func snapAction(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(.plain)
            .font(.system(size: 10, weight: .medium))
            .foregroundStyle(ObsidianTokens.mutedText)
    }

    private func snapExcerpt(_ snap: SnapIndexEntry) -> String {
        let note = snap.note.trimmingCharacters(in: .whitespacesAndNewlines)
        if !note.isEmpty { return note }
        if let ocr = snap.ocrExcerpt?.trimmingCharacters(in: .whitespacesAndNewlines), !ocr.isEmpty {
            return ocr
        }
        return "Snap"
    }

    private func snapTimeLabel(_ date: Date) -> String {
        MalexFormatters.formatCompactTime(date)
    }

    @ViewBuilder
    private var todaysQuickNotesSection: some View {
        let notes = Array((model.status?.recentNotes ?? []).prefix(5))
        if !notes.isEmpty {
            CompactCard {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Today’s Quick Notes")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    ForEach(notes) { note in
                        HStack(alignment: .top, spacing: 8) {
                            Text(noteTimeLabel(note.createdAt))
                                .font(.system(size: 10, weight: .medium, design: .monospaced))
                                .foregroundStyle(ObsidianTokens.mutedText)
                                .frame(width: 36, alignment: .leading)
                            Text(note.text)
                                .font(.system(size: 12))
                                .foregroundStyle(ObsidianTokens.primaryText)
                                .lineLimit(2)
                            Spacer(minLength: 0)
                            Button("Copy") {
                                onCommand(.copyNoteText(note.text))
                            }
                            .buttonStyle(.plain)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(ObsidianTokens.mutedText)
                        }
                    }
                }
            }
        }
    }

    private func noteTimeLabel(_ raw: String) -> String {
        guard let date = HUDTitleFormatter.parseTimestamp(raw) else { return "—" }
        return snapTimeLabel(date)
    }

    private var scratchpadSection: some View {
        let preview = model.status?.scratchpadPreview?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return CompactCard {
            VStack(alignment: .leading, spacing: 6) {
                Text("Today’s Scratchpad")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)
                if !preview.isEmpty {
                    Text(preview)
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.secondaryText)
                        .lineLimit(3)
                }
                HStack(spacing: 6) {
                    TextField("Append to Today Scratchpad…", text: $scratchDraft)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.primaryText)
                        .onSubmit(submitScratchpad)
                    Button("Add", action: submitScratchpad)
                        .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                        .disabled(scratchDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }

    private func submitScratchpad() {
        let trimmed = scratchDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        onCommand(.inlineAppendScratchpad(trimmed))
    }
}
