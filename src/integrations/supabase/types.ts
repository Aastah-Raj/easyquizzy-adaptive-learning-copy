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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      ads_settings: {
        Row: {
          ads_enabled: boolean
          affiliates_enabled: boolean
          tier: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          ads_enabled?: boolean
          affiliates_enabled?: boolean
          tier: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          ads_enabled?: boolean
          affiliates_enabled?: boolean
          tier?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      affiliate_products: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          currency: string | null
          description: string | null
          id: string
          image_url: string | null
          kind: string
          max_accuracy: number
          min_accuracy: number
          price_cents: number | null
          priority: number
          target_cohorts: string[]
          target_tiers: string[]
          target_topics: string[]
          target_url: string
          title: string
          updated_at: string
          vendor: string | null
        }
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          currency?: string | null
          description?: string | null
          id?: string
          image_url?: string | null
          kind: string
          max_accuracy?: number
          min_accuracy?: number
          price_cents?: number | null
          priority?: number
          target_cohorts?: string[]
          target_tiers?: string[]
          target_topics?: string[]
          target_url: string
          title: string
          updated_at?: string
          vendor?: string | null
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          currency?: string | null
          description?: string | null
          id?: string
          image_url?: string | null
          kind?: string
          max_accuracy?: number
          min_accuracy?: number
          price_cents?: number | null
          priority?: number
          target_cohorts?: string[]
          target_tiers?: string[]
          target_topics?: string[]
          target_url?: string
          title?: string
          updated_at?: string
          vendor?: string | null
        }
        Relationships: []
      }
      ai_generation_cache: {
        Row: {
          cache_key: string
          count: number
          created_at: string
          difficulty: number
          exam_type: string
          hits: number
          id: string
          last_used_at: string
          model: string
          payload: Json
          topic: string
        }
        Insert: {
          cache_key: string
          count: number
          created_at?: string
          difficulty: number
          exam_type: string
          hits?: number
          id?: string
          last_used_at?: string
          model: string
          payload: Json
          topic: string
        }
        Update: {
          cache_key?: string
          count?: number
          created_at?: string
          difficulty?: number
          exam_type?: string
          hits?: number
          id?: string
          last_used_at?: string
          model?: string
          payload?: Json
          topic?: string
        }
        Relationships: []
      }
      badges: {
        Row: {
          code: string
          created_at: string
          criteria: Json
          description: string
          icon: string
          id: string
          name: string
        }
        Insert: {
          code: string
          created_at?: string
          criteria?: Json
          description: string
          icon?: string
          id?: string
          name: string
        }
        Update: {
          code?: string
          created_at?: string
          criteria?: Json
          description?: string
          icon?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      billing_plans: {
        Row: {
          active: boolean
          amount_paise: number
          code: string
          created_at: string
          currency: string
          description: string | null
          entitlements: Json
          features: Json
          gst_rate: number
          id: string
          interval: string | null
          interval_count: number | null
          kind: string
          name: string
          razorpay_plan_id: string | null
          sort_order: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          amount_paise: number
          code: string
          created_at?: string
          currency?: string
          description?: string | null
          entitlements?: Json
          features?: Json
          gst_rate?: number
          id?: string
          interval?: string | null
          interval_count?: number | null
          kind: string
          name: string
          razorpay_plan_id?: string | null
          sort_order?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          amount_paise?: number
          code?: string
          created_at?: string
          currency?: string
          description?: string | null
          entitlements?: Json
          features?: Json
          gst_rate?: number
          id?: string
          interval?: string | null
          interval_count?: number | null
          kind?: string
          name?: string
          razorpay_plan_id?: string | null
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      daily_gk_sets: {
        Row: {
          brief: string | null
          categories: string[]
          created_at: string
          id: string
          question_ids: string[]
          set_date: string
        }
        Insert: {
          brief?: string | null
          categories?: string[]
          created_at?: string
          id?: string
          question_ids?: string[]
          set_date: string
        }
        Update: {
          brief?: string | null
          categories?: string[]
          created_at?: string
          id?: string
          question_ids?: string[]
          set_date?: string
        }
        Relationships: []
      }
      exam_attempts: {
        Row: {
          accuracy: number
          avg_time_ms: number
          correct_count: number
          created_at: string
          duration_seconds: number
          exam_type: string
          id: string
          num_questions: number
          score: number
          started_at: string
          status: string
          submitted_at: string | null
          theta: number
          topic: string | null
          total: number
          updated_at: string
          user_id: string
        }
        Insert: {
          accuracy?: number
          avg_time_ms?: number
          correct_count?: number
          created_at?: string
          duration_seconds?: number
          exam_type?: string
          id?: string
          num_questions: number
          score?: number
          started_at?: string
          status?: string
          submitted_at?: string | null
          theta?: number
          topic?: string | null
          total?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          accuracy?: number
          avg_time_ms?: number
          correct_count?: number
          created_at?: string
          duration_seconds?: number
          exam_type?: string
          id?: string
          num_questions?: number
          score?: number
          started_at?: string
          status?: string
          submitted_at?: string | null
          theta?: number
          topic?: string | null
          total?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      generation_jobs: {
        Row: {
          cache_hit: boolean
          created_at: string
          error: string | null
          id: string
          inserted_count: number
          params: Json
          requested_by: string
          status: string
          updated_at: string
        }
        Insert: {
          cache_hit?: boolean
          created_at?: string
          error?: string | null
          id?: string
          inserted_count?: number
          params: Json
          requested_by: string
          status?: string
          updated_at?: string
        }
        Update: {
          cache_hit?: boolean
          created_at?: string
          error?: string | null
          id?: string
          inserted_count?: number
          params?: Json
          requested_by?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      gk_articles: {
        Row: {
          category: string
          content_hash: string | null
          created_at: string
          id: string
          published_at: string | null
          source: string
          summary: string | null
          title: string
          url: string | null
        }
        Insert: {
          category?: string
          content_hash?: string | null
          created_at?: string
          id?: string
          published_at?: string | null
          source: string
          summary?: string | null
          title: string
          url?: string | null
        }
        Update: {
          category?: string
          content_hash?: string | null
          created_at?: string
          id?: string
          published_at?: string | null
          source?: string
          summary?: string | null
          title?: string
          url?: string | null
        }
        Relationships: []
      }
      gk_attempts: {
        Row: {
          answers: Json
          completed_at: string
          id: string
          score: number
          set_id: string
          total: number
          user_id: string
        }
        Insert: {
          answers?: Json
          completed_at?: string
          id?: string
          score?: number
          set_id: string
          total?: number
          user_id: string
        }
        Update: {
          answers?: Json
          completed_at?: string
          id?: string
          score?: number
          set_id?: string
          total?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "gk_attempts_set_id_fkey"
            columns: ["set_id"]
            isOneToOne: false
            referencedRelation: "daily_gk_sets"
            referencedColumns: ["id"]
          },
        ]
      }
      gk_questions: {
        Row: {
          approved: boolean
          article_id: string | null
          category: string
          correct_index: number
          created_at: string
          difficulty: number
          explanation: string | null
          id: string
          options: Json
          question: string
        }
        Insert: {
          approved?: boolean
          article_id?: string | null
          category?: string
          correct_index: number
          created_at?: string
          difficulty?: number
          explanation?: string | null
          id?: string
          options: Json
          question: string
        }
        Update: {
          approved?: boolean
          article_id?: string | null
          category?: string
          correct_index?: number
          created_at?: string
          difficulty?: number
          explanation?: string | null
          id?: string
          options?: Json
          question?: string
        }
        Relationships: [
          {
            foreignKeyName: "gk_questions_article_id_fkey"
            columns: ["article_id"]
            isOneToOne: false
            referencedRelation: "gk_articles"
            referencedColumns: ["id"]
          },
        ]
      }
      match_rooms: {
        Row: {
          created_at: string
          current_idx: number
          difficulty: number
          finished_at: string | null
          host_answers: Json
          host_id: string
          host_score: number
          id: string
          num_questions: number
          opponent_answers: Json
          opponent_id: string | null
          opponent_score: number
          question_ids: string[]
          started_at: string | null
          status: string
          topic: string
          updated_at: string
          winner_id: string | null
        }
        Insert: {
          created_at?: string
          current_idx?: number
          difficulty?: number
          finished_at?: string | null
          host_answers?: Json
          host_id: string
          host_score?: number
          id?: string
          num_questions?: number
          opponent_answers?: Json
          opponent_id?: string | null
          opponent_score?: number
          question_ids?: string[]
          started_at?: string | null
          status?: string
          topic: string
          updated_at?: string
          winner_id?: string | null
        }
        Update: {
          created_at?: string
          current_idx?: number
          difficulty?: number
          finished_at?: string | null
          host_answers?: Json
          host_id?: string
          host_score?: number
          id?: string
          num_questions?: number
          opponent_answers?: Json
          opponent_id?: string | null
          opponent_score?: number
          question_ids?: string[]
          started_at?: string | null
          status?: string
          topic?: string
          updated_at?: string
          winner_id?: string | null
        }
        Relationships: []
      }
      payments: {
        Row: {
          amount_paise: number
          created_at: string
          currency: string
          id: string
          kind: string
          method: string | null
          notes: Json
          plan_id: string | null
          razorpay_order_id: string | null
          razorpay_payment_id: string | null
          razorpay_subscription_id: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          amount_paise: number
          created_at?: string
          currency?: string
          id?: string
          kind: string
          method?: string | null
          notes?: Json
          plan_id?: string | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          razorpay_subscription_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_paise?: number
          created_at?: string
          currency?: string
          id?: string
          kind?: string
          method?: string | null
          notes?: Json
          plan_id?: string | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          razorpay_subscription_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "billing_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string | null
          id: string
          onboarded: boolean
          target_exams: string[] | null
          ui_mode: string
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id: string
          onboarded?: boolean
          target_exams?: string[] | null
          ui_mode?: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          onboarded?: boolean
          target_exams?: string[] | null
          ui_mode?: string
          updated_at?: string
        }
        Relationships: []
      }
      question_bank: {
        Row: {
          approved: boolean
          bloom_level: string | null
          correct_index: number
          created_at: string
          difficulty: number
          exam_type: string
          explanation: string | null
          id: string
          irt_a: number
          irt_b: number
          irt_c: number
          options: Json
          question: string
          skill: string | null
          source: string | null
          subtopic: string | null
          topic: string
          updated_at: string
        }
        Insert: {
          approved?: boolean
          bloom_level?: string | null
          correct_index: number
          created_at?: string
          difficulty: number
          exam_type?: string
          explanation?: string | null
          id?: string
          irt_a?: number
          irt_b?: number
          irt_c?: number
          options: Json
          question: string
          skill?: string | null
          source?: string | null
          subtopic?: string | null
          topic: string
          updated_at?: string
        }
        Update: {
          approved?: boolean
          bloom_level?: string | null
          correct_index?: number
          created_at?: string
          difficulty?: number
          exam_type?: string
          explanation?: string | null
          id?: string
          irt_a?: number
          irt_b?: number
          irt_c?: number
          options?: Json
          question?: string
          skill?: string | null
          source?: string | null
          subtopic?: string | null
          topic?: string
          updated_at?: string
        }
        Relationships: []
      }
      razorpay_events: {
        Row: {
          event_id: string
          event_type: string
          id: string
          payload: Json
          processed_at: string
        }
        Insert: {
          event_id: string
          event_type: string
          id?: string
          payload: Json
          processed_at?: string
        }
        Update: {
          event_id?: string
          event_type?: string
          id?: string
          payload?: Json
          processed_at?: string
        }
        Relationships: []
      }
      responses: {
        Row: {
          attempt_id: string
          created_at: string
          difficulty: number
          id: string
          is_correct: boolean
          question_id: string
          selected_index: number | null
          time_ms: number
          user_id: string
        }
        Insert: {
          attempt_id: string
          created_at?: string
          difficulty: number
          id?: string
          is_correct?: boolean
          question_id: string
          selected_index?: number | null
          time_ms?: number
          user_id: string
        }
        Update: {
          attempt_id?: string
          created_at?: string
          difficulty?: number
          id?: string
          is_correct?: boolean
          question_id?: string
          selected_index?: number | null
          time_ms?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "responses_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "exam_attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "responses_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "question_bank"
            referencedColumns: ["id"]
          },
        ]
      }
      sim_attempts: {
        Row: {
          accuracy: number
          correct_count: number
          exam_type: string
          id: string
          num_questions: number
          score: number
          sim_user_id: string
          submitted_at: string
          theta: number
          topic: string
        }
        Insert: {
          accuracy: number
          correct_count: number
          exam_type: string
          id?: string
          num_questions: number
          score: number
          sim_user_id: string
          submitted_at?: string
          theta?: number
          topic: string
        }
        Update: {
          accuracy?: number
          correct_count?: number
          exam_type?: string
          id?: string
          num_questions?: number
          score?: number
          sim_user_id?: string
          submitted_at?: string
          theta?: number
          topic?: string
        }
        Relationships: [
          {
            foreignKeyName: "sim_attempts_sim_user_id_fkey"
            columns: ["sim_user_id"]
            isOneToOne: false
            referencedRelation: "sim_users"
            referencedColumns: ["id"]
          },
        ]
      }
      sim_responses: {
        Row: {
          attempt_id: string
          created_at: string
          difficulty: number
          id: string
          is_correct: boolean
          question_id: string | null
          sim_user_id: string
          time_ms: number
        }
        Insert: {
          attempt_id: string
          created_at?: string
          difficulty: number
          id?: string
          is_correct: boolean
          question_id?: string | null
          sim_user_id: string
          time_ms?: number
        }
        Update: {
          attempt_id?: string
          created_at?: string
          difficulty?: number
          id?: string
          is_correct?: boolean
          question_id?: string | null
          sim_user_id?: string
          time_ms?: number
        }
        Relationships: [
          {
            foreignKeyName: "sim_responses_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "sim_attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sim_responses_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "question_bank"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sim_responses_sim_user_id_fkey"
            columns: ["sim_user_id"]
            isOneToOne: false
            referencedRelation: "sim_users"
            referencedColumns: ["id"]
          },
        ]
      }
      sim_users: {
        Row: {
          created_at: string
          display_name: string
          id: string
          skill_theta: number
          target_exam: string
          tier: string
        }
        Insert: {
          created_at?: string
          display_name: string
          id?: string
          skill_theta?: number
          target_exam: string
          tier?: string
        }
        Update: {
          created_at?: string
          display_name?: string
          id?: string
          skill_theta?: number
          target_exam?: string
          tier?: string
        }
        Relationships: []
      }
      user_badges: {
        Row: {
          badge_id: string
          earned_at: string
          id: string
          user_id: string
        }
        Insert: {
          badge_id: string
          earned_at?: string
          id?: string
          user_id: string
        }
        Update: {
          badge_id?: string
          earned_at?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_badges_badge_id_fkey"
            columns: ["badge_id"]
            isOneToOne: false
            referencedRelation: "badges"
            referencedColumns: ["id"]
          },
        ]
      }
      user_cohorts: {
        Row: {
          label: Database["public"]["Enums"]["cohort_label"]
          labeled_at: string
          score: number
          signals: Json
          user_id: string
        }
        Insert: {
          label: Database["public"]["Enums"]["cohort_label"]
          labeled_at?: string
          score?: number
          signals?: Json
          user_id: string
        }
        Update: {
          label?: Database["public"]["Enums"]["cohort_label"]
          labeled_at?: string
          score?: number
          signals?: Json
          user_id?: string
        }
        Relationships: []
      }
      user_entitlements: {
        Row: {
          ai_credits: number
          exam_passes: string[]
          premium_until: string | null
          streak_freezes: number
          tier: string
          updated_at: string
          user_id: string
        }
        Insert: {
          ai_credits?: number
          exam_passes?: string[]
          premium_until?: string | null
          streak_freezes?: number
          tier?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          ai_credits?: number
          exam_passes?: string[]
          premium_until?: string | null
          streak_freezes?: number
          tier?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_skill_profile: {
        Row: {
          accuracy: number
          attempts: number
          bandit_state: Json
          theta: number
          topic_mastery: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          accuracy?: number
          attempts?: number
          bandit_state?: Json
          theta?: number
          topic_mastery?: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          accuracy?: number
          attempts?: number
          bandit_state?: Json
          theta?: number
          topic_mastery?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_stats: {
        Row: {
          current_streak: number
          last_active_date: string | null
          league: string
          level: number
          longest_streak: number
          updated_at: string
          user_id: string
          week_start: string
          weekly_xp: number
          xp: number
        }
        Insert: {
          current_streak?: number
          last_active_date?: string | null
          league?: string
          level?: number
          longest_streak?: number
          updated_at?: string
          user_id: string
          week_start?: string
          weekly_xp?: number
          xp?: number
        }
        Update: {
          current_streak?: number
          last_active_date?: string | null
          league?: string
          level?: number
          longest_streak?: number
          updated_at?: string
          user_id?: string
          week_start?: string
          weekly_xp?: number
          xp?: number
        }
        Relationships: []
      }
      user_subscriptions: {
        Row: {
          cancel_at_period_end: boolean
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          plan_id: string
          razorpay_subscription_id: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          plan_id: string
          razorpay_subscription_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          plan_id?: string
          razorpay_subscription_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "billing_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      xp_events: {
        Row: {
          amount: number
          attempt_id: string | null
          created_at: string
          id: string
          reason: string
          user_id: string
        }
        Insert: {
          amount: number
          attempt_id?: string | null
          created_at?: string
          id?: string
          reason: string
          user_id: string
        }
        Update: {
          amount?: number
          attempt_id?: string | null
          created_at?: string
          id?: string
          reason?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      sim_kpi_cohorts: {
        Row: {
          avg_accuracy: number | null
          cohort: string | null
          tier: string | null
          users: number | null
        }
        Relationships: []
      }
      sim_kpi_exam_topics: {
        Row: {
          attempts: number | null
          avg_accuracy: number | null
          avg_score: number | null
          exam_type: string | null
          topic: string | null
        }
        Relationships: []
      }
      sim_kpi_overview: {
        Row: {
          avg_accuracy: number | null
          free_users: number | null
          premium_users: number | null
          pro_users: number | null
          total_attempts: number | null
          total_responses: number | null
          total_users: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      apply_plan_entitlements: {
        Args: { _period_end?: string; _plan_id: string; _user_id: string }
        Returns: undefined
      }
      award_xp: {
        Args: {
          _amount: number
          _attempt_id?: string
          _reason: string
          _user_id: string
        }
        Returns: {
          current_streak: number
          last_active_date: string | null
          league: string
          level: number
          longest_streak: number
          updated_at: string
          user_id: string
          week_start: string
          weekly_xp: number
          xp: number
        }
        SetofOptions: {
          from: "*"
          to: "user_stats"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      get_ads_settings_for_user: {
        Args: { _user_id: string }
        Returns: {
          ads_enabled: boolean
          affiliates_enabled: boolean
          tier: string
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      kpi_bank_coverage: {
        Args: never
        Returns: {
          difficulty: number
          n: number
          topic: string
        }[]
      }
      kpi_cohort_distribution: {
        Args: never
        Returns: {
          avg_score: number
          label: Database["public"]["Enums"]["cohort_label"]
          users: number
        }[]
      }
      kpi_cohort_metrics: {
        Args: {
          _difficulty?: string
          _exam_type?: string
          _from?: string
          _to?: string
        }
        Returns: {
          completion_rate: number
          label: Database["public"]["Enums"]["cohort_label"]
          median_score: number
          retention_7d: number
          users: number
        }[]
      }
      kpi_cohort_trends: {
        Args: {
          _difficulty?: string
          _exam_type?: string
          _from?: string
          _tier?: string
          _to?: string
        }
        Returns: {
          completion_rate: number
          day: string
          label: Database["public"]["Enums"]["cohort_label"]
          median_score: number
          retention_7d: number
        }[]
      }
      kpi_dau: {
        Args: { _days?: number }
        Returns: {
          active_users: number
          day: string
        }[]
      }
      kpi_exam_topics: {
        Args: { _days?: number }
        Returns: {
          attempts: number
          avg_accuracy: number
          avg_score: number
          topic: string
        }[]
      }
      kpi_exam_types: {
        Args: never
        Returns: {
          exam_type: string
        }[]
      }
      kpi_gk_engagement: {
        Args: { _days?: number }
        Returns: {
          attempts: number
          avg_score: number
          day: string
        }[]
      }
      kpi_overview: {
        Args: never
        Returns: {
          dau_today: number
          total_attempts: number
          total_questions: number
          total_users: number
          total_xp_awarded: number
          weekly_active: number
        }[]
      }
      kpi_top_users: {
        Args: { _limit?: number }
        Returns: {
          current_streak: number
          display_name: string
          league: string
          level: number
          user_id: string
          xp: number
        }[]
      }
      label_user_cohorts: { Args: never; Returns: number }
      recommend_for_user: {
        Args: { _kind?: string; _limit?: number; _user_id: string }
        Returns: {
          currency: string
          description: string
          id: string
          image_url: string
          kind: string
          price_cents: number
          score: number
          target_url: string
          title: string
          vendor: string
        }[]
      }
    }
    Enums: {
      app_role: "user" | "premium" | "pro" | "admin" | "institution_admin"
      cohort_label:
        | "high_performer"
        | "consistent_learner"
        | "improving"
        | "struggling"
        | "at_risk"
        | "premium_candidate"
        | "new_user"
        | "dormant"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["user", "premium", "pro", "admin", "institution_admin"],
      cohort_label: [
        "high_performer",
        "consistent_learner",
        "improving",
        "struggling",
        "at_risk",
        "premium_candidate",
        "new_user",
        "dormant",
      ],
    },
  },
} as const
