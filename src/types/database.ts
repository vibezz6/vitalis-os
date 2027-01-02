export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.2"
  }
  public: {
    Tables: {
      benchmarks: {
        Row: {
          created_at: string
          day_date: string
          higher_is_better: boolean
          id: string
          metric_value: number
          name: string
          notes: string | null
          unit: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          day_date: string
          higher_is_better?: boolean
          id?: string
          metric_value: number
          name: string
          notes?: string | null
          unit?: string
          user_id: string
        }
        Update: {
          created_at?: string
          day_date?: string
          higher_is_better?: boolean
          id?: string
          metric_value?: number
          name?: string
          notes?: string | null
          unit?: string
          user_id?: string
        }
        Relationships: []
      }
      body_metrics: {
        Row: {
          body_fat_pct: number | null
          created_at: string
          day_date: string
          id: string
          notes: string | null
          source: string
          updated_at: string
          user_id: string
          weight_lb: number | null
        }
        ComputedFields: never
        Insert: {
          body_fat_pct?: number | null
          created_at?: string
          day_date: string
          id?: string
          notes?: string | null
          source?: string
          updated_at?: string
          user_id: string
          weight_lb?: number | null
        }
        Update: {
          body_fat_pct?: number | null
          created_at?: string
          day_date?: string
          id?: string
          notes?: string | null
          source?: string
          updated_at?: string
          user_id?: string
          weight_lb?: number | null
        }
        Relationships: []
      }
      commitments: {
        Row: {
          amount_cents: number
          cadence: string
          category: string
          created_at: string
          id: string
          name: string
          next_due_date: string
          notes: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          cadence?: string
          category?: string
          created_at?: string
          id?: string
          name: string
          next_due_date: string
          notes?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_cents?: number
          cadence?: string
          category?: string
          created_at?: string
          id?: string
          name?: string
          next_due_date?: string
          notes?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      custom_exercises: {
        Row: {
          created_at: string
          cue: string
          default_reps: string
          default_sets: number
          equipment: string
          id: string
          name: string
          primary_muscle: string
          slug: string
          user_id: string
          weighted: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          cue?: string
          default_reps?: string
          default_sets?: number
          equipment?: string
          id?: string
          name: string
          primary_muscle: string
          slug: string
          user_id: string
          weighted?: boolean
        }
        Update: {
          created_at?: string
          cue?: string
          default_reps?: string
          default_sets?: number
          equipment?: string
          id?: string
          name?: string
          primary_muscle?: string
          slug?: string
          user_id?: string
          weighted?: boolean
        }
        Relationships: []
      }
      daily_entries: {
        Row: {
          created_at: string
          day_date: string
          day_rating: number | null
          deleted_at: string | null
          energy_level: number | null
          evening_open_loops: string | null
          evening_wins: string | null
          focus_level: number | null
          id: string
          journal_markdown: string
          mood: string | null
          pinned: boolean
          quick_notes: NonNullable<Json>
          revision: number
          ritual_evening_done_at: string | null
          ritual_morning_done_at: string | null
          tags: string[]
          tomorrow_mit_drafts: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          day_date: string
          day_rating?: number | null
          deleted_at?: string | null
          energy_level?: number | null
          evening_open_loops?: string | null
          evening_wins?: string | null
          focus_level?: number | null
          id?: string
          journal_markdown?: string
          mood?: string | null
          pinned?: boolean
          quick_notes?: NonNullable<Json>
          revision?: number
          ritual_evening_done_at?: string | null
          ritual_morning_done_at?: string | null
          tags?: string[]
          tomorrow_mit_drafts?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          day_date?: string
          day_rating?: number | null
          deleted_at?: string | null
          energy_level?: number | null
          evening_open_loops?: string | null
          evening_wins?: string | null
          focus_level?: number | null
          id?: string
          journal_markdown?: string
          mood?: string | null
          pinned?: boolean
          quick_notes?: NonNullable<Json>
          revision?: number
          ritual_evening_done_at?: string | null
          ritual_morning_done_at?: string | null
          tags?: string[]
          tomorrow_mit_drafts?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      decisions: {
        Row: {
          actual_outcome: string | null
          choice: string
          confidence: number
          context: string | null
          created_at: string
          decided_date: string
          expected_outcome: string | null
          goal_id: string | null
          id: string
          outcome_score: number | null
          review_date: string | null
          reviewed_at: string | null
          status: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          actual_outcome?: string | null
          choice: string
          confidence?: number
          context?: string | null
          created_at?: string
          decided_date: string
          expected_outcome?: string | null
          goal_id?: string | null
          id?: string
          outcome_score?: number | null
          review_date?: string | null
          reviewed_at?: string | null
          status?: string
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          actual_outcome?: string | null
          choice?: string
          confidence?: number
          context?: string | null
          created_at?: string
          decided_date?: string
          expected_outcome?: string | null
          goal_id?: string | null
          id?: string
          outcome_score?: number | null
          review_date?: string | null
          reviewed_at?: string | null
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "decisions_goal_same_user"
            columns: ["goal_id", "user_id"]
            isOneToOne: false
            referencedRelation: "goals"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      desktop_activity_blocks: {
        Row: {
          app_name: string
          category: string
          context_switches: number
          created_at: string
          day_date: string
          device_id: string | null
          domain: string | null
          duration_sec: number
          ended_at: string
          engagement_mode?: string | null
          focus_quality?: number | null
          id: string
          input_cadence_score?: number | null
          is_late_night: boolean
          is_lock_in?: boolean
          micro_glances?: number
          project_label?: string | null
          started_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_name: string
          category: string
          context_switches?: number
          created_at?: string
          day_date: string
          device_id?: string | null
          domain?: string | null
          duration_sec: number
          ended_at: string
          engagement_mode?: string | null
          focus_quality?: number | null
          id?: string
          input_cadence_score?: number | null
          is_late_night?: boolean
          is_lock_in?: boolean
          micro_glances?: number
          project_label?: string | null
          started_at: string
          updated_at?: string
          user_id: string
        }
        Update: {
          app_name?: string
          category?: string
          context_switches?: number
          created_at?: string
          day_date?: string
          device_id?: string | null
          domain?: string | null
          duration_sec?: number
          ended_at?: string
          engagement_mode?: string | null
          focus_quality?: number | null
          id?: string
          input_cadence_score?: number | null
          is_late_night?: boolean
          is_lock_in?: boolean
          micro_glances?: number
          project_label?: string | null
          started_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "desktop_activity_blocks_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "desktop_devices"
            referencedColumns: ["id"]
          },
        ]
      }
      desktop_snaps: {
        Row: {
          byte_size: number
          captured_at: string
          cluster_id: string | null
          created_at: string
          day_date: string
          destination: string
          dhash: string | null
          domain: string | null
          height: number
          id: string
          mime_type: string
          note: string
          ocr_boxes: Json | null
          ocr_excerpt: string | null
          source_app: string
          storage_path: string
          updated_at: string
          user_id: string
          width: number
        }
        ComputedFields: never
        Insert: {
          byte_size?: number
          captured_at?: string
          cluster_id?: string | null
          created_at?: string
          day_date: string
          destination?: string
          dhash?: string | null
          domain?: string | null
          height?: number
          id?: string
          mime_type?: string
          note?: string
          ocr_boxes?: Json | null
          ocr_excerpt?: string | null
          source_app?: string
          storage_path: string
          updated_at?: string
          user_id: string
          width?: number
        }
        Update: {
          byte_size?: number
          captured_at?: string
          cluster_id?: string | null
          created_at?: string
          day_date?: string
          destination?: string
          dhash?: string | null
          domain?: string | null
          height?: number
          id?: string
          mime_type?: string
          note?: string
          ocr_boxes?: Json | null
          ocr_excerpt?: string | null
          source_app?: string
          storage_path?: string
          updated_at?: string
          user_id?: string
          width?: number
        }
        Relationships: []
      }
      desktop_devices: {
        Row: {
          app_version: string | null
          created_at: string
          id: string
          label: string
          last_seen_at: string | null
          revoked_at: string | null
          tracking_paused: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_version?: string | null
          created_at?: string
          id?: string
          label?: string
          last_seen_at?: string | null
          revoked_at?: string | null
          tracking_paused?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          app_version?: string | null
          created_at?: string
          id?: string
          label?: string
          last_seen_at?: string | null
          revoked_at?: string | null
          tracking_paused?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      experiment_days: {
        Row: {
          adhered: boolean
          created_at: string
          day_date: string
          experiment_id: string
          id: string
          notes: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          adhered?: boolean
          created_at?: string
          day_date: string
          experiment_id: string
          id?: string
          notes?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          adhered?: boolean
          created_at?: string
          day_date?: string
          experiment_id?: string
          id?: string
          notes?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "experiment_days_experiment_id_user_id_fkey"
            columns: ["experiment_id", "user_id"]
            isOneToOne: false
            referencedRelation: "experiments"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      experiments: {
        Row: {
          baseline_days: number
          conclusion: string | null
          created_at: string
          duration_days: number
          hypothesis: string | null
          id: string
          protocol: string | null
          start_date: string
          status: string
          title: string
          updated_at: string
          user_id: string
          washout_days: number
        }
        ComputedFields: never
        Insert: {
          baseline_days?: number
          conclusion?: string | null
          created_at?: string
          duration_days?: number
          hypothesis?: string | null
          id?: string
          protocol?: string | null
          start_date: string
          status?: string
          title: string
          updated_at?: string
          user_id: string
          washout_days?: number
        }
        Update: {
          baseline_days?: number
          conclusion?: string | null
          created_at?: string
          duration_days?: number
          hypothesis?: string | null
          id?: string
          protocol?: string | null
          start_date?: string
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
          washout_days?: number
        }
        Relationships: []
      }
      goal_milestones: {
        Row: {
          created_at: string
          done: boolean
          done_at: string | null
          done_day_date: string | null
          goal_id: string
          id: string
          sort_order: number
          target_date: string | null
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          done?: boolean
          done_at?: string | null
          done_day_date?: string | null
          goal_id: string
          id?: string
          sort_order?: number
          target_date?: string | null
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          done?: boolean
          done_at?: string | null
          done_day_date?: string | null
          goal_id?: string
          id?: string
          sort_order?: number
          target_date?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "goal_milestones_goal_same_user"
            columns: ["goal_id", "user_id"]
            isOneToOne: false
            referencedRelation: "goals"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      goals: {
        Row: {
          completed_at: string | null
          created_at: string
          current_value: number
          domain: string
          id: string
          metric_label: string | null
          notes: string | null
          sort_order: number
          status: string
          target_date: string | null
          target_value: number | null
          title: string
          unit: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          current_value?: number
          domain?: string
          id?: string
          metric_label?: string | null
          notes?: string | null
          sort_order?: number
          status?: string
          target_date?: string | null
          target_value?: number | null
          title: string
          unit?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          current_value?: number
          domain?: string
          id?: string
          metric_label?: string | null
          notes?: string | null
          sort_order?: number
          status?: string
          target_date?: string | null
          target_value?: number | null
          title?: string
          unit?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      habit_logs: {
        Row: {
          completed: boolean
          day_date: string
          exempt_reason: string | null
          habit_id: string
          habit_key: string
          id: string
          logged_at: string
          note: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed?: boolean
          day_date?: string
          exempt_reason?: string | null
          habit_id: string
          habit_key: string
          id?: string
          logged_at?: string
          note?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          completed?: boolean
          day_date?: string
          exempt_reason?: string | null
          habit_id?: string
          habit_key?: string
          id?: string
          logged_at?: string
          note?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "habit_logs_habit_same_user"
            columns: ["habit_id", "user_id"]
            isOneToOne: false
            referencedRelation: "habits"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      habits: {
        Row: {
          archived: boolean
          cadence: string
          created_at: string
          id: string
          name: string
          sort_order: number
          target_days_per_week: number
          time_of_day: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          cadence?: string
          created_at?: string
          id?: string
          name: string
          sort_order?: number
          target_days_per_week?: number
          time_of_day?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          archived?: boolean
          cadence?: string
          created_at?: string
          id?: string
          name?: string
          sort_order?: number
          target_days_per_week?: number
          time_of_day?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      hydration_logs: {
        Row: {
          amount_ml: number
          day_date: string
          drink_type: string
          id: string
          logged_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_ml: number
          day_date?: string
          drink_type?: string
          id?: string
          logged_at?: string
          user_id: string
        }
        Update: {
          amount_ml?: number
          day_date?: string
          drink_type?: string
          id?: string
          logged_at?: string
          user_id?: string
        }
        Relationships: []
      }
      personal_notes: {
        Row: {
          content: string
          created_at: string
          energy_level: number | null
          hydration_snapshot_ml: number | null
          id: string
          mood: string | null
          pinned: boolean
          recovery_snapshot: number | null
          sleep_snapshot: number | null
          tags: string[]
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          energy_level?: number | null
          hydration_snapshot_ml?: number | null
          id?: string
          mood?: string | null
          pinned?: boolean
          recovery_snapshot?: number | null
          sleep_snapshot?: number | null
          tags?: string[]
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          energy_level?: number | null
          hydration_snapshot_ml?: number | null
          id?: string
          mood?: string | null
          pinned?: boolean
          recovery_snapshot?: number | null
          sleep_snapshot?: number | null
          tags?: string[]
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      personal_records: {
        Row: {
          achieved_at: string
          best_est_1rm: number
          best_set_volume: number
          exercise_name: string
          exercise_slug: string
          id: string
          max_reps: number
          max_weight_lb: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          achieved_at?: string
          best_est_1rm?: number
          best_set_volume?: number
          exercise_name: string
          exercise_slug: string
          id?: string
          max_reps?: number
          max_weight_lb?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          achieved_at?: string
          best_est_1rm?: number
          best_set_volume?: number
          exercise_name?: string
          exercise_slug?: string
          id?: string
          max_reps?: number
          max_weight_lb?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          active_focus: Json | null
          audio_chime_enabled: boolean
          created_at: string
          daily_water_goal_bottles: number
          daily_water_goal_ml: number
          display_name: string
          height_in: number | null
          id: string
          lock_in_presets: Json | null
          manifesto: string
          max_hr: number
          rest_target_pct: number
          simple_mode: boolean
          sleep_default_wake_hhmm: string
          sleep_keep_open_apps: NonNullable<Json>
          timezone: string | null
          travel_from: string | null
          travel_until: string | null
          updated_at: string
          voice_coach_enabled: boolean
          water_bottle_ml: number
          weight_lb: number | null
        }
        ComputedFields: never
        Insert: {
          active_focus?: Json | null
          audio_chime_enabled?: boolean
          created_at?: string
          daily_water_goal_bottles?: number
          daily_water_goal_ml?: number
          display_name?: string
          height_in?: number | null
          id: string
          lock_in_presets?: Json | null
          manifesto?: string
          max_hr?: number
          rest_target_pct?: number
          simple_mode?: boolean
          sleep_default_wake_hhmm?: string
          sleep_keep_open_apps?: NonNullable<Json>
          timezone?: string | null
          travel_from?: string | null
          travel_until?: string | null
          updated_at?: string
          voice_coach_enabled?: boolean
          water_bottle_ml?: number
          weight_lb?: number | null
        }
        Update: {
          active_focus?: Json | null
          audio_chime_enabled?: boolean
          created_at?: string
          daily_water_goal_bottles?: number
          daily_water_goal_ml?: number
          display_name?: string
          height_in?: number | null
          id?: string
          lock_in_presets?: Json | null
          manifesto?: string
          max_hr?: number
          rest_target_pct?: number
          simple_mode?: boolean
          sleep_default_wake_hhmm?: string
          sleep_keep_open_apps?: NonNullable<Json>
          timezone?: string | null
          travel_from?: string | null
          travel_until?: string | null
          updated_at?: string
          voice_coach_enabled?: boolean
          water_bottle_ml?: number
          weight_lb?: number | null
        }
        Relationships: []
      }
      scratchpad: {
        Row: {
          body: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      sleep_sanctuary_sessions: {
        Row: {
          actual_wake_at: string | null
          alarm_snoozes: number
          apps_closed_count: number
          apps_kept_open: string[]
          created_at: string
          day_date: string
          id: string
          notes: string | null
          planned_wake_at: string | null
          started_at: string
          updated_at: string
          user_id: string
          wake_source: string
        }
        ComputedFields: never
        Insert: {
          actual_wake_at?: string | null
          alarm_snoozes?: number
          apps_closed_count?: number
          apps_kept_open?: string[]
          created_at?: string
          day_date: string
          id?: string
          notes?: string | null
          planned_wake_at?: string | null
          started_at?: string
          updated_at?: string
          user_id: string
          wake_source?: string
        }
        Update: {
          actual_wake_at?: string | null
          alarm_snoozes?: number
          apps_closed_count?: number
          apps_kept_open?: string[]
          created_at?: string
          day_date?: string
          id?: string
          notes?: string | null
          planned_wake_at?: string | null
          started_at?: string
          updated_at?: string
          user_id?: string
          wake_source?: string
        }
        Relationships: []
      }
      study_sessions: {
        Row: {
          app_breakdown: Json | null
          created_at: string
          day_date: string
          duration_min: number
          focus_rating: number | null
          goal_id: string | null
          id: string
          idle_pauses: number
          is_lock_in: boolean
          kind: string
          mode: string | null
          notes: string | null
          planned_min: number | null
          preset_key: string | null
          started_at: string
          subject: string
          task_id: string | null
          time_of_day: string | null
          topic: string | null
          trimmed_idle_sec: number
          user_id: string
          verified_sec: number | null
        }
        ComputedFields: never
        Insert: {
          app_breakdown?: Json | null
          created_at?: string
          day_date: string
          duration_min: number
          focus_rating?: number | null
          goal_id?: string | null
          id?: string
          idle_pauses?: number
          is_lock_in?: boolean
          kind?: string
          mode?: string | null
          notes?: string | null
          planned_min?: number | null
          preset_key?: string | null
          started_at?: string
          subject: string
          task_id?: string | null
          time_of_day?: string | null
          topic?: string | null
          trimmed_idle_sec?: number
          user_id: string
          verified_sec?: number | null
        }
        Update: {
          app_breakdown?: Json | null
          created_at?: string
          day_date?: string
          duration_min?: number
          focus_rating?: number | null
          goal_id?: string | null
          id?: string
          idle_pauses?: number
          is_lock_in?: boolean
          kind?: string
          mode?: string | null
          notes?: string | null
          planned_min?: number | null
          preset_key?: string | null
          started_at?: string
          subject?: string
          task_id?: string | null
          time_of_day?: string | null
          topic?: string | null
          trimmed_idle_sec?: number
          user_id?: string
          verified_sec?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "study_sessions_goal_same_user"
            columns: ["goal_id", "user_id"]
            isOneToOne: false
            referencedRelation: "goals"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "study_sessions_task_same_user"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      tasks: {
        Row: {
          category: string | null
          completed_at: string | null
          completed_day_date: string | null
          created_at: string
          due_date: string | null
          estimate_min: number | null
          goal_id: string | null
          id: string
          is_priority: boolean
          notes: string | null
          priority_slot: number | null
          recur_parent_id: string | null
          recur_rule: string | null
          recur_weekday: number | null
          scheduled_date: string | null
          sort_order: number
          status: string
          tags: string[]
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          completed_at?: string | null
          completed_day_date?: string | null
          created_at?: string
          due_date?: string | null
          estimate_min?: number | null
          goal_id?: string | null
          id?: string
          is_priority?: boolean
          notes?: string | null
          priority_slot?: number | null
          recur_parent_id?: string | null
          recur_rule?: string | null
          recur_weekday?: number | null
          scheduled_date?: string | null
          sort_order?: number
          status?: string
          tags?: string[]
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: string | null
          completed_at?: string | null
          completed_day_date?: string | null
          created_at?: string
          due_date?: string | null
          estimate_min?: number | null
          goal_id?: string | null
          id?: string
          is_priority?: boolean
          notes?: string | null
          priority_slot?: number | null
          recur_parent_id?: string | null
          recur_rule?: string | null
          recur_weekday?: number | null
          scheduled_date?: string | null
          sort_order?: number
          status?: string
          tags?: string[]
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_goal_same_user"
            columns: ["goal_id", "user_id"]
            isOneToOne: false
            referencedRelation: "goals"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      vault_items: {
        Row: {
          completed_at: string | null
          completed_day_date: string | null
          created_at: string
          deleted_at: string | null
          goal_id: string | null
          id: string
          kind: string
          next_review_date: string | null
          notes: string | null
          review_stage: number
          sort_order: number
          started_at: string | null
          status: string
          takeaway: string | null
          title: string
          updated_at: string
          url: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          completed_day_date?: string | null
          created_at?: string
          deleted_at?: string | null
          goal_id?: string | null
          id?: string
          kind?: string
          next_review_date?: string | null
          notes?: string | null
          review_stage?: number
          sort_order?: number
          started_at?: string | null
          status?: string
          takeaway?: string | null
          title: string
          updated_at?: string
          url?: string | null
          user_id: string
        }
        Update: {
          completed_at?: string | null
          completed_day_date?: string | null
          created_at?: string
          deleted_at?: string | null
          goal_id?: string | null
          id?: string
          kind?: string
          next_review_date?: string | null
          notes?: string | null
          review_stage?: number
          sort_order?: number
          started_at?: string | null
          status?: string
          takeaway?: string | null
          title?: string
          updated_at?: string
          url?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vault_items_goal_same_user"
            columns: ["goal_id", "user_id"]
            isOneToOne: false
            referencedRelation: "goals"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      weekly_reviews: {
        Row: {
          biggest_win: string | null
          completed_at: string | null
          created_at: string
          friction: string | null
          id: string
          metrics: NonNullable<Json>
          next_focus: string | null
          updated_at: string
          user_id: string
          week_start_date: string
        }
        ComputedFields: never
        Insert: {
          biggest_win?: string | null
          completed_at?: string | null
          created_at?: string
          friction?: string | null
          id?: string
          metrics?: NonNullable<Json>
          next_focus?: string | null
          updated_at?: string
          user_id: string
          week_start_date: string
        }
        Update: {
          biggest_win?: string | null
          completed_at?: string | null
          created_at?: string
          friction?: string | null
          id?: string
          metrics?: NonNullable<Json>
          next_focus?: string | null
          updated_at?: string
          user_id?: string
          week_start_date?: string
        }
        Relationships: []
      }
      whoop_connections: {
        Row: {
          access_token: string
          created_at: string
          expires_at: string
          last_sync_attempt_at: string | null
          last_sync_error: string | null
          last_sync_error_code: string | null
          last_synced_at: string | null
          last_webhook_at: string | null
          refresh_token: string | null
          scope: string | null
          sync_locked_until: string | null
          updated_at: string
          user_id: string
          whoop_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          access_token: string
          created_at?: string
          expires_at: string
          last_sync_attempt_at?: string | null
          last_sync_error?: string | null
          last_sync_error_code?: string | null
          last_synced_at?: string | null
          last_webhook_at?: string | null
          refresh_token?: string | null
          scope?: string | null
          sync_locked_until?: string | null
          updated_at?: string
          user_id: string
          whoop_user_id?: string | null
        }
        Update: {
          access_token?: string
          created_at?: string
          expires_at?: string
          last_sync_attempt_at?: string | null
          last_sync_error?: string | null
          last_sync_error_code?: string | null
          last_synced_at?: string | null
          last_webhook_at?: string | null
          refresh_token?: string | null
          scope?: string | null
          sync_locked_until?: string | null
          updated_at?: string
          user_id?: string
          whoop_user_id?: string | null
        }
        Relationships: []
      }
      whoop_daily_metrics: {
        Row: {
          avg_hr: number | null
          awake_min: number | null
          cycle_end: string | null
          cycle_id: string | null
          cycle_score_state: string | null
          cycle_start: string | null
          day_date: string
          deep_min: number | null
          hrv_rmssd_milli: number | null
          id: string
          kilojoule: number | null
          light_min: number | null
          max_hr: number | null
          nap_count: number
          nap_total_min: number
          recovery_score: number | null
          recovery_score_state: string | null
          rem_min: number | null
          respiratory_rate: number | null
          resting_heart_rate: number | null
          skin_temp_celsius: number | null
          sleep_consistency: number | null
          sleep_cycles: number | null
          sleep_debt_min: number | null
          sleep_disturbances: number | null
          sleep_duration_min: number | null
          sleep_efficiency: number | null
          sleep_end: string | null
          sleep_id: string | null
          sleep_need_baseline_min: number | null
          sleep_need_nap_min: number | null
          sleep_need_strain_min: number | null
          sleep_performance: number | null
          sleep_score_state: string | null
          sleep_start: string | null
          spo2_percentage: number | null
          step_count: number | null
          strain: number | null
          timezone_offset: string | null
          total_in_bed_min: number | null
          updated_at: string
          user_calibrating: boolean | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          avg_hr?: number | null
          awake_min?: number | null
          cycle_end?: string | null
          cycle_id?: string | null
          cycle_score_state?: string | null
          cycle_start?: string | null
          day_date: string
          deep_min?: number | null
          hrv_rmssd_milli?: number | null
          id?: string
          kilojoule?: number | null
          light_min?: number | null
          max_hr?: number | null
          nap_count?: number
          nap_total_min?: number
          recovery_score?: number | null
          recovery_score_state?: string | null
          rem_min?: number | null
          respiratory_rate?: number | null
          resting_heart_rate?: number | null
          skin_temp_celsius?: number | null
          sleep_consistency?: number | null
          sleep_cycles?: number | null
          sleep_debt_min?: number | null
          sleep_disturbances?: number | null
          sleep_duration_min?: number | null
          sleep_efficiency?: number | null
          sleep_end?: string | null
          sleep_id?: string | null
          sleep_need_baseline_min?: number | null
          sleep_need_nap_min?: number | null
          sleep_need_strain_min?: number | null
          sleep_performance?: number | null
          sleep_score_state?: string | null
          sleep_start?: string | null
          spo2_percentage?: number | null
          step_count?: number | null
          strain?: number | null
          timezone_offset?: string | null
          total_in_bed_min?: number | null
          updated_at?: string
          user_calibrating?: boolean | null
          user_id: string
        }
        Update: {
          avg_hr?: number | null
          awake_min?: number | null
          cycle_end?: string | null
          cycle_id?: string | null
          cycle_score_state?: string | null
          cycle_start?: string | null
          day_date?: string
          deep_min?: number | null
          hrv_rmssd_milli?: number | null
          id?: string
          kilojoule?: number | null
          light_min?: number | null
          max_hr?: number | null
          nap_count?: number
          nap_total_min?: number
          recovery_score?: number | null
          recovery_score_state?: string | null
          rem_min?: number | null
          respiratory_rate?: number | null
          resting_heart_rate?: number | null
          skin_temp_celsius?: number | null
          sleep_consistency?: number | null
          sleep_cycles?: number | null
          sleep_debt_min?: number | null
          sleep_disturbances?: number | null
          sleep_duration_min?: number | null
          sleep_efficiency?: number | null
          sleep_end?: string | null
          sleep_id?: string | null
          sleep_need_baseline_min?: number | null
          sleep_need_nap_min?: number | null
          sleep_need_strain_min?: number | null
          sleep_performance?: number | null
          sleep_score_state?: string | null
          sleep_start?: string | null
          spo2_percentage?: number | null
          step_count?: number | null
          strain?: number | null
          timezone_offset?: string | null
          total_in_bed_min?: number | null
          updated_at?: string
          user_calibrating?: boolean | null
          user_id?: string
        }
        Relationships: []
      }
      whoop_webhook_events: {
        Row: {
          attempts: number
          event_key: string
          event_type: string
          last_error: string | null
          processed_at: string | null
          received_at: string
          synced: boolean
          synced_at: string | null
          whoop_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          event_key: string
          event_type: string
          last_error?: string | null
          processed_at?: string | null
          received_at?: string
          synced?: boolean
          synced_at?: string | null
          whoop_user_id?: string | null
        }
        Update: {
          attempts?: number
          event_key?: string
          event_type?: string
          last_error?: string | null
          processed_at?: string | null
          received_at?: string
          synced?: boolean
          synced_at?: string | null
          whoop_user_id?: string | null
        }
        Relationships: []
      }
      whoop_workouts: {
        Row: {
          avg_hr: number | null
          created_at: string
          distance_meter: number | null
          duration_min: number | null
          end_time: string | null
          id: string
          kilojoule: number | null
          max_hr: number | null
          percent_recorded: number | null
          sport_id: number | null
          sport_name: string | null
          start_time: string
          strain: number | null
          time_of_day: string | null
          timezone_offset: string | null
          user_id: string
          whoop_workout_id: string
          zone_durations: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          avg_hr?: number | null
          created_at?: string
          distance_meter?: number | null
          duration_min?: number | null
          end_time?: string | null
          id?: string
          kilojoule?: number | null
          max_hr?: number | null
          percent_recorded?: number | null
          sport_id?: number | null
          sport_name?: string | null
          start_time: string
          strain?: number | null
          time_of_day?: string | null
          timezone_offset?: string | null
          user_id: string
          whoop_workout_id: string
          zone_durations?: NonNullable<Json>
        }
        Update: {
          avg_hr?: number | null
          created_at?: string
          distance_meter?: number | null
          duration_min?: number | null
          end_time?: string | null
          id?: string
          kilojoule?: number | null
          max_hr?: number | null
          percent_recorded?: number | null
          sport_id?: number | null
          sport_name?: string | null
          start_time?: string
          strain?: number | null
          time_of_day?: string | null
          timezone_offset?: string | null
          user_id?: string
          whoop_workout_id?: string
          zone_durations?: NonNullable<Json>
        }
        Relationships: []
      }
      workout_sessions: {
        Row: {
          avg_live_hr: number | null
          created_at: string
          day_date: string
          deleted_at: string | null
          duration_min: number | null
          ended_at: string | null
          focus: string | null
          id: string
          max_live_hr: number | null
          muscles_worked: string[]
          notes: string | null
          recovery_at_start: number | null
          started_at: string
          title: string
          total_volume_lb: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          avg_live_hr?: number | null
          created_at?: string
          day_date: string
          deleted_at?: string | null
          duration_min?: number | null
          ended_at?: string | null
          focus?: string | null
          id?: string
          max_live_hr?: number | null
          muscles_worked?: string[]
          notes?: string | null
          recovery_at_start?: number | null
          started_at?: string
          title: string
          total_volume_lb?: number
          user_id: string
        }
        Update: {
          avg_live_hr?: number | null
          created_at?: string
          day_date?: string
          deleted_at?: string | null
          duration_min?: number | null
          ended_at?: string | null
          focus?: string | null
          id?: string
          max_live_hr?: number | null
          muscles_worked?: string[]
          notes?: string | null
          recovery_at_start?: number | null
          started_at?: string
          title?: string
          total_volume_lb?: number
          user_id?: string
        }
        Relationships: []
      }
      workout_sets: {
        Row: {
          completed_at: string
          equipment: string
          exercise_name: string
          exercise_slug: string
          id: string
          is_pr: boolean
          is_warmup: boolean
          load_type: string
          muscle_group: string
          peak_hr: number | null
          recovery_hr: number | null
          reps: number
          rest_seconds: number | null
          rpe: number | null
          session_id: string
          set_number: number
          unit: string
          user_id: string
          weight_lb: number
        }
        ComputedFields: never
        Insert: {
          completed_at?: string
          equipment: string
          exercise_name: string
          exercise_slug: string
          id?: string
          is_pr?: boolean
          is_warmup?: boolean
          load_type?: string
          muscle_group: string
          peak_hr?: number | null
          recovery_hr?: number | null
          reps: number
          rest_seconds?: number | null
          rpe?: number | null
          session_id: string
          set_number: number
          unit?: string
          user_id: string
          weight_lb?: number
        }
        Update: {
          completed_at?: string
          equipment?: string
          exercise_name?: string
          exercise_slug?: string
          id?: string
          is_pr?: boolean
          is_warmup?: boolean
          load_type?: string
          muscle_group?: string
          peak_hr?: number | null
          recovery_hr?: number | null
          reps?: number
          rest_seconds?: number | null
          rpe?: number | null
          session_id?: string
          set_number?: number
          unit?: string
          user_id?: string
          weight_lb?: number
        }
        Relationships: [
          {
            foreignKeyName: "workout_sets_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "workout_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      workout_templates: {
        Row: {
          created_at: string
          description: string | null
          exercises: NonNullable<Json>
          focus: string | null
          id: string
          name: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          exercises?: NonNullable<Json>
          focus?: string | null
          id?: string
          name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          description?: string | null
          exercises?: NonNullable<Json>
          focus?: string | null
          id?: string
          name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      advance_vault_review: {
        Args: {
          p_action: string
          p_day_date: string
          p_id: string
          p_takeaway?: string
        }
        Returns: {
          completed_at: string | null
          completed_day_date: string | null
          created_at: string
          deleted_at: string | null
          goal_id: string | null
          id: string
          kind: string
          next_review_date: string | null
          notes: string | null
          review_stage: number
          sort_order: number
          started_at: string | null
          status: string
          takeaway: string | null
          title: string
          updated_at: string
          url: string | null
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "vault_items"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      append_quick_note: {
        Args: {
          p_bullet_id: string
          p_created_at?: string
          p_day_date: string
          p_text: string
        }
        Returns: {
          created_at: string
          day_date: string
          day_rating: number | null
          deleted_at: string | null
          energy_level: number | null
          evening_open_loops: string | null
          evening_wins: string | null
          focus_level: number | null
          id: string
          journal_markdown: string
          mood: string | null
          pinned: boolean
          quick_notes: NonNullable<Json>
          revision: number
          ritual_evening_done_at: string | null
          ritual_morning_done_at: string | null
          tags: string[]
          tomorrow_mit_drafts: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "daily_entries"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      complete_sleep_sanctuary: {
        Args: {
          p_actual_wake_at: string
          p_alarm_snoozes?: number
          p_notes?: string
          p_session_id: string
          p_wake_source: string
        }
        Returns: {
          actual_wake_at: string | null
          alarm_snoozes: number
          apps_closed_count: number
          apps_kept_open: string[]
          created_at: string
          day_date: string
          id: string
          notes: string | null
          planned_wake_at: string | null
          started_at: string
          updated_at: string
          user_id: string
          wake_source: string
        }
        SetofOptions: {
          from: "*"
          to: "sleep_sanctuary_sessions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      complete_task: {
        Args: {
          p_completed_day_date: string
          p_done: boolean
          p_task_id: string
        }
        Returns: {
          category: string | null
          completed_at: string | null
          completed_day_date: string | null
          created_at: string
          due_date: string | null
          estimate_min: number | null
          goal_id: string | null
          id: string
          is_priority: boolean
          notes: string | null
          priority_slot: number | null
          recur_parent_id: string | null
          recur_rule: string | null
          recur_weekday: number | null
          scheduled_date: string | null
          sort_order: number
          status: string
          tags: string[]
          title: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "tasks"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      delete_quick_note: {
        Args: { p_bullet_id: string; p_day_date: string }
        Returns: {
          created_at: string
          day_date: string
          day_rating: number | null
          deleted_at: string | null
          energy_level: number | null
          evening_open_loops: string | null
          evening_wins: string | null
          focus_level: number | null
          id: string
          journal_markdown: string
          mood: string | null
          pinned: boolean
          quick_notes: NonNullable<Json>
          revision: number
          ritual_evening_done_at: string | null
          ritual_morning_done_at: string | null
          tags: string[]
          tomorrow_mit_drafts: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "daily_entries"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      increment_goal_value: {
        Args: { p_delta: number; p_goal_id: string }
        Returns: {
          completed_at: string | null
          created_at: string
          current_value: number
          domain: string
          id: string
          metric_label: string | null
          notes: string | null
          sort_order: number
          status: string
          target_date: string | null
          target_value: number | null
          title: string
          unit: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "goals"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      log_experiment_day: {
        Args: {
          p_adhered: boolean
          p_day_date: string
          p_experiment_id: string
          p_notes?: string
        }
        Returns: {
          adhered: boolean
          created_at: string
          day_date: string
          experiment_id: string
          id: string
          notes: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "experiment_days"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      promote_quick_note: {
        Args: {
          p_bullet_id: string
          p_day_date: string
          p_remove_after?: boolean
          p_stamp: string
        }
        Returns: Json
      }
      reorder_tasks: {
        Args: { p_ids: string[] }
        Returns: {
          category: string | null
          completed_at: string | null
          completed_day_date: string | null
          created_at: string
          due_date: string | null
          estimate_min: number | null
          goal_id: string | null
          id: string
          is_priority: boolean
          notes: string | null
          priority_slot: number | null
          recur_parent_id: string | null
          recur_rule: string | null
          recur_weekday: number | null
          scheduled_date: string | null
          sort_order: number
          status: string
          tags: string[]
          title: string
          updated_at: string
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "tasks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      restore_quick_note: {
        Args: {
          p_bullet_id: string
          p_created_at: string
          p_day_date: string
          p_journal_markdown: string
          p_text: string
        }
        Returns: {
          created_at: string
          day_date: string
          day_rating: number | null
          deleted_at: string | null
          energy_level: number | null
          evening_open_loops: string | null
          evening_wins: string | null
          focus_level: number | null
          id: string
          journal_markdown: string
          mood: string | null
          pinned: boolean
          quick_notes: NonNullable<Json>
          revision: number
          ritual_evening_done_at: string | null
          ritual_morning_done_at: string | null
          tags: string[]
          tomorrow_mit_drafts: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "daily_entries"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      restore_soft_deleted: {
        Args: { p_entity: string; p_id: string }
        Returns: boolean
      }
      rollover_open_tasks: {
        Args: { p_today: string }
        Returns: {
          category: string | null
          completed_at: string | null
          completed_day_date: string | null
          created_at: string
          due_date: string | null
          estimate_min: number | null
          goal_id: string | null
          id: string
          is_priority: boolean
          notes: string | null
          priority_slot: number | null
          recur_parent_id: string | null
          recur_rule: string | null
          recur_weekday: number | null
          scheduled_date: string | null
          sort_order: number
          status: string
          tags: string[]
          title: string
          updated_at: string
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "tasks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      save_daily_entry_checked: {
        Args: {
          p_day_date: string
          p_expected_revision?: number
          p_fields: Json
        }
        Returns: {
          created_at: string
          day_date: string
          day_rating: number | null
          deleted_at: string | null
          energy_level: number | null
          evening_open_loops: string | null
          evening_wins: string | null
          focus_level: number | null
          id: string
          journal_markdown: string
          mood: string | null
          pinned: boolean
          quick_notes: NonNullable<Json>
          revision: number
          ritual_evening_done_at: string | null
          ritual_morning_done_at: string | null
          tags: string[]
          tomorrow_mit_drafts: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "daily_entries"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_daily_ritual: {
        Args: {
          p_day_date: string
          p_evening_open_loops?: string
          p_evening_wins?: string
          p_ritual_evening_done_at?: string
          p_ritual_morning_done_at?: string
          p_tomorrow_mit_drafts?: Json
        }
        Returns: {
          created_at: string
          day_date: string
          day_rating: number | null
          deleted_at: string | null
          energy_level: number | null
          evening_open_loops: string | null
          evening_wins: string | null
          focus_level: number | null
          id: string
          journal_markdown: string
          mood: string | null
          pinned: boolean
          quick_notes: NonNullable<Json>
          revision: number
          ritual_evening_done_at: string | null
          ritual_morning_done_at: string | null
          tags: string[]
          tomorrow_mit_drafts: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "daily_entries"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_goal_milestone_done: {
        Args: {
          p_done: boolean
          p_done_day_date: string
          p_milestone_id: string
        }
        Returns: {
          created_at: string
          done: boolean
          done_at: string | null
          done_day_date: string | null
          goal_id: string
          id: string
          sort_order: number
          target_date: string | null
          title: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "goal_milestones"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_habit_log_exempt: {
        Args: {
          p_day_date: string
          p_exempt_reason?: string
          p_habit_id: string
        }
        Returns: {
          completed: boolean
          day_date: string
          exempt_reason: string | null
          habit_id: string
          habit_key: string
          id: string
          logged_at: string
          note: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "habit_logs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_task_priority: {
        Args: { p_scheduled_date: string; p_slot: number; p_task_id: string }
        Returns: {
          category: string | null
          completed_at: string | null
          completed_day_date: string | null
          created_at: string
          due_date: string | null
          estimate_min: number | null
          goal_id: string | null
          id: string
          is_priority: boolean
          notes: string | null
          priority_slot: number | null
          recur_parent_id: string | null
          recur_rule: string | null
          recur_weekday: number | null
          scheduled_date: string | null
          sort_order: number
          status: string
          tags: string[]
          title: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "tasks"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_vault_item_status: {
        Args: { p_day_date: string; p_id: string; p_status: string }
        Returns: {
          completed_at: string | null
          completed_day_date: string | null
          created_at: string
          deleted_at: string | null
          goal_id: string | null
          id: string
          kind: string
          next_review_date: string | null
          notes: string | null
          review_stage: number
          sort_order: number
          started_at: string | null
          status: string
          takeaway: string | null
          title: string
          updated_at: string
          url: string | null
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "vault_items"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      toggle_habit_log: {
        Args: {
          p_completed: boolean
          p_day_date: string
          p_habit_id: string
          p_id: string
        }
        Returns: {
          completed: boolean
          day_date: string
          exempt_reason: string | null
          habit_id: string
          habit_key: string
          id: string
          logged_at: string
          note: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "habit_logs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_quick_note: {
        Args: { p_bullet_id: string; p_day_date: string; p_text: string }
        Returns: {
          created_at: string
          day_date: string
          day_rating: number | null
          deleted_at: string | null
          energy_level: number | null
          evening_open_loops: string | null
          evening_wins: string | null
          focus_level: number | null
          id: string
          journal_markdown: string
          mood: string | null
          pinned: boolean
          quick_notes: NonNullable<Json>
          revision: number
          ritual_evening_done_at: string | null
          ritual_morning_done_at: string | null
          tags: string[]
          tomorrow_mit_drafts: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "daily_entries"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      upsert_body_metric: {
        Args: {
          p_body_fat_pct?: number
          p_day_date: string
          p_notes?: string
          p_source?: string
          p_weight_lb: number
        }
        Returns: {
          body_fat_pct: number | null
          created_at: string
          day_date: string
          id: string
          notes: string | null
          source: string
          updated_at: string
          user_id: string
          weight_lb: number | null
        }
        SetofOptions: {
          from: "*"
          to: "body_metrics"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      get_desktop_activity_daily_rollups: {
        Args: { p_start_date: string; p_timezone?: string }
        Returns: {
          block_count: number
          call_sec: number
          comms_sec: number
          context_switches: number
          day_date: string
          deep_work_sec: number
          distraction_sec: number
          hourly_buckets: Json
          idle_sec: number
          late_night_sec: number
          private_sec: number
          shallow_sec: number
          top_apps: Json
        }[]
      }
      get_desktop_activity_daily_rollups_v2: {
        Args: { p_start_date: string; p_timezone?: string }
        Returns: {
          avg_focus_quality: number | null
          block_count: number
          call_sec: number
          comms_sec: number
          context_switches: number
          creation_sec: number
          day_date: string
          deep_work_sec: number
          distraction_sec: number
          hourly_buckets: Json
          idle_sec: number
          late_night_sec: number
          micro_glances: number
          passive_media_sec: number
          private_sec: number
          reading_sec: number
          shallow_sec: number
          top_apps: Json
          top_projects: Json
        }[]
      }
      upsert_desktop_activity_blocks: {
        Args: { p_blocks: Json; p_device_id?: string }
        Returns: number
      }
      upsert_weekly_review: {
        Args: {
          p_biggest_win: string
          p_friction: string
          p_metrics: Json
          p_next_focus: string
          p_week_start_date: string
        }
        Returns: {
          biggest_win: string | null
          completed_at: string | null
          created_at: string
          friction: string | null
          id: string
          metrics: NonNullable<Json>
          next_focus: string | null
          updated_at: string
          user_id: string
          week_start_date: string
        }
        SetofOptions: {
          from: "*"
          to: "weekly_reviews"
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
