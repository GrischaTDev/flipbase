export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      account_subscription_changes: {
        Row: {
          account_id: string
          addon_cancels_at: string | null
          addon_paid_until: string | null
          addon_reconciled_at: string | null
          addon_status: string | null
          addon_subscription_id: string | null
          booking_id: number
          created_at: string
          details: NonNullable<Json>
          expected_revision: number
          expires_at: string
          id: string
          invoice_id: string | null
          schedule_id: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          addon_cancels_at?: string | null
          addon_paid_until?: string | null
          addon_reconciled_at?: string | null
          addon_status?: string | null
          addon_subscription_id?: string | null
          booking_id: number
          created_at?: string
          details: NonNullable<Json>
          expected_revision: number
          expires_at: string
          id?: string
          invoice_id?: string | null
          schedule_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          addon_cancels_at?: string | null
          addon_paid_until?: string | null
          addon_reconciled_at?: string | null
          addon_status?: string | null
          addon_subscription_id?: string | null
          booking_id?: number
          created_at?: string
          details?: NonNullable<Json>
          expected_revision?: number
          expires_at?: string
          id?: string
          invoice_id?: string | null
          schedule_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_subscription_changes_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "cloud_beta_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      account_subscription_credit_grants: {
        Row: {
          booking_id: number
          change_id: string | null
          created_at: string
          credits: number
          id: number
          kind: string
          period_end: string
          period_start: string
          plan_key: string
          stripe_invoice_id: string
        }
        ComputedFields: never
        Insert: {
          booking_id: number
          change_id?: string | null
          created_at?: string
          credits: number
          id?: never
          kind: string
          period_end: string
          period_start: string
          plan_key: string
          stripe_invoice_id: string
        }
        Update: {
          booking_id?: number
          change_id?: string | null
          created_at?: string
          credits?: number
          id?: never
          kind?: string
          period_end?: string
          period_start?: string
          plan_key?: string
          stripe_invoice_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_subscription_credit_grants_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "cloud_beta_subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_subscription_credit_grants_change_id_fkey"
            columns: ["change_id"]
            isOneToOne: true
            referencedRelation: "account_subscription_changes"
            referencedColumns: ["id"]
          },
        ]
      }
      activity_logs: {
        Row: {
          action: string
          created_at: string
          id: string
          inventory_item_id: string | null
          notes: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          id?: string
          inventory_item_id?: string | null
          notes?: string | null
          workspace_id: string
        }
        Update: {
          action?: string
          created_at?: string
          id?: string
          inventory_item_id?: string | null
          notes?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_logs_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["workspace_id", "inventory_item_id"]
          },
          {
            foreignKeyName: "activity_logs_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "activity_logs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_connection_accounts: {
        Row: {
          ai_connection_id: string
          connection_id: string
          id: number
        }
        ComputedFields: never
        Insert: {
          ai_connection_id: string
          connection_id: string
          id?: never
        }
        Update: {
          ai_connection_id?: string
          connection_id?: string
          id?: never
        }
        Relationships: [
          {
            foreignKeyName: "ai_connection_accounts_ai_connection_id_fkey"
            columns: ["ai_connection_id"]
            isOneToOne: false
            referencedRelation: "ai_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_connection_accounts_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_connection_requests: {
        Row: {
          action: string
          ai_connection_id: string
          created_at: string
          decision: string | null
          id: string
          input: NonNullable<Json>
          result: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action: string
          ai_connection_id: string
          created_at?: string
          decision?: string | null
          id: string
          input: NonNullable<Json>
          result: NonNullable<Json>
        }
        Update: {
          action?: string
          ai_connection_id?: string
          created_at?: string
          decision?: string | null
          id?: string
          input?: NonNullable<Json>
          result?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "ai_connection_requests_ai_connection_id_fkey"
            columns: ["ai_connection_id"]
            isOneToOne: false
            referencedRelation: "ai_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_connections: {
        Row: {
          access_mode: string
          accounts_changed_at: string | null
          authorization_id: string
          client_id: string
          connected_at: string | null
          created_at: string
          id: string
          last_used_at: string | null
          pending: boolean
          permissions: Json | null
          permissions_changed_at: string | null
          revoked_at: string | null
          session_id: string | null
          user_id: string
          workspace_id: string
          ai_connection_scope: {
            ai_connection_id: string
            connection_id: string
          } | null
        }
        ComputedFields: "ai_connection_scope"
        Insert: {
          access_mode: string
          accounts_changed_at?: string | null
          authorization_id: string
          client_id: string
          connected_at?: string | null
          created_at?: string
          id?: string
          last_used_at?: string | null
          pending?: boolean
          permissions?: Json | null
          permissions_changed_at?: string | null
          revoked_at?: string | null
          session_id?: string | null
          user_id: string
          workspace_id: string
        }
        Update: {
          access_mode?: string
          accounts_changed_at?: string | null
          authorization_id?: string
          client_id?: string
          connected_at?: string | null
          created_at?: string
          id?: string
          last_used_at?: string | null
          pending?: boolean
          permissions?: Json | null
          permissions_changed_at?: string | null
          revoked_at?: string | null
          session_id?: string | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_connections_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_system_prompts: {
        Row: {
          content: string
          prompt_key: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          content: string
          prompt_key: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          content?: string
          prompt_key?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      app_notifications: {
        Row: {
          created_at: string
          id: string
          link: string | null
          message: string
          read: boolean
          title: string
          type: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          link?: string | null
          message: string
          read?: boolean
          title: string
          type?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          id?: string
          link?: string | null
          message?: string
          read?: boolean
          title?: string
          type?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_notifications_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      article_media_cleanup_jobs: {
        Row: {
          article_id: string
          article_kind: string
          attempt_count: number
          bucket_id: string
          completed_at: string | null
          created_at: string
          id: number
          last_error: string | null
          next_attempt_at: string
          storage_path: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          article_id: string
          article_kind: string
          attempt_count?: number
          bucket_id?: string
          completed_at?: string | null
          created_at?: string
          id?: never
          last_error?: string | null
          next_attempt_at?: string
          storage_path: string
          workspace_id: string
        }
        Update: {
          article_id?: string
          article_kind?: string
          attempt_count?: number
          bucket_id?: string
          completed_at?: string | null
          created_at?: string
          id?: never
          last_error?: string | null
          next_attempt_at?: string
          storage_path?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "article_media_cleanup_jobs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_transactions: {
        Row: {
          amount: number
          booked_at: string | null
          booking_date: string
          counterparty_iban: string | null
          counterparty_name: string
          created_at: string
          currency: string
          id: string
          match_json: Json | null
          notes: string | null
          purpose: string
          source_format: string | null
          status: string
          value_date: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          booked_at?: string | null
          booking_date: string
          counterparty_iban?: string | null
          counterparty_name: string
          created_at?: string
          currency?: string
          id?: string
          match_json?: Json | null
          notes?: string | null
          purpose: string
          source_format?: string | null
          status?: string
          value_date?: string | null
          workspace_id: string
        }
        Update: {
          amount?: number
          booked_at?: string | null
          booking_date?: string
          counterparty_iban?: string | null
          counterparty_name?: string
          created_at?: string
          currency?: string
          id?: string
          match_json?: Json | null
          notes?: string | null
          purpose?: string
          source_format?: string | null
          status?: string
          value_date?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_transactions_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      beta_application_attempts: {
        Row: {
          created_at: string
          id: number
          origin_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          origin_hash: string
        }
        Update: {
          created_at?: string
          id?: never
          origin_hash?: string
        }
        Relationships: []
      }
      beta_applications: {
        Row: {
          auth_user_id: string | null
          consent_at: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          email: string
          first_name: string
          granted_days: number | null
          id: string
          invitation_expires_at: string | null
          invitation_last_error: string | null
          invitation_sent_at: string | null
          invitation_status: string
          last_name: string
          operator_email_last_error: string | null
          operator_email_sent_at: string | null
          operator_email_status: string
          receipt_email_last_error: string | null
          receipt_email_sent_at: string | null
          receipt_email_status: string
          registered_at: string | null
          registration_link_kind: string
          rejection_email_last_error: string | null
          rejection_email_sent_at: string | null
          rejection_email_status: string
          revoked_at: string | null
          status: string
          withdrawal_last_error: string | null
          withdrawal_status: string
          withdrawal_user_id: string | null
          withdrawal_workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          auth_user_id?: string | null
          consent_at?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          email: string
          first_name: string
          granted_days?: number | null
          id?: string
          invitation_expires_at?: string | null
          invitation_last_error?: string | null
          invitation_sent_at?: string | null
          invitation_status?: string
          last_name: string
          operator_email_last_error?: string | null
          operator_email_sent_at?: string | null
          operator_email_status?: string
          receipt_email_last_error?: string | null
          receipt_email_sent_at?: string | null
          receipt_email_status?: string
          registered_at?: string | null
          registration_link_kind?: string
          rejection_email_last_error?: string | null
          rejection_email_sent_at?: string | null
          rejection_email_status?: string
          revoked_at?: string | null
          status?: string
          withdrawal_last_error?: string | null
          withdrawal_status?: string
          withdrawal_user_id?: string | null
          withdrawal_workspace_id?: string | null
        }
        Update: {
          auth_user_id?: string | null
          consent_at?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          email?: string
          first_name?: string
          granted_days?: number | null
          id?: string
          invitation_expires_at?: string | null
          invitation_last_error?: string | null
          invitation_sent_at?: string | null
          invitation_status?: string
          last_name?: string
          operator_email_last_error?: string | null
          operator_email_sent_at?: string | null
          operator_email_status?: string
          receipt_email_last_error?: string | null
          receipt_email_sent_at?: string | null
          receipt_email_status?: string
          registered_at?: string | null
          registration_link_kind?: string
          rejection_email_last_error?: string | null
          rejection_email_sent_at?: string | null
          rejection_email_status?: string
          revoked_at?: string | null
          status?: string
          withdrawal_last_error?: string | null
          withdrawal_status?: string
          withdrawal_user_id?: string | null
          withdrawal_workspace_id?: string | null
        }
        Relationships: []
      }
      beta_discord_links: {
        Row: {
          auth_user_id: string
          created_at: string
          discord_user_id: string
          id: number
          role_assigned_at: string | null
        }
        ComputedFields: never
        Insert: {
          auth_user_id: string
          created_at?: string
          discord_user_id: string
          id?: never
          role_assigned_at?: string | null
        }
        Update: {
          auth_user_id?: string
          created_at?: string
          discord_user_id?: string
          id?: never
          role_assigned_at?: string | null
        }
        Relationships: []
      }
      beta_lifecycle_operations: {
        Row: {
          action: string
          application_id: string | null
          created_at: string
          id: number
          lease_expires_at: string
          lease_id: string
          request_id: string
          result: NonNullable<Json>
          status: string
        }
        ComputedFields: never
        Insert: {
          action: string
          application_id?: string | null
          created_at?: string
          id?: never
          lease_expires_at?: string
          lease_id?: string
          request_id: string
          result?: NonNullable<Json>
          status?: string
        }
        Update: {
          action?: string
          application_id?: string | null
          created_at?: string
          id?: never
          lease_expires_at?: string
          lease_id?: string
          request_id?: string
          result?: NonNullable<Json>
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "beta_lifecycle_operations_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "beta_applications"
            referencedColumns: ["id"]
          },
        ]
      }
      beta_registration_links: {
        Row: {
          application_id: string
          consumed_at: string | null
          expires_at: string
          id: number
          issued_at: string
          revoked_at: string | null
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          application_id: string
          consumed_at?: string | null
          expires_at: string
          id?: never
          issued_at?: string
          revoked_at?: string | null
          token_hash: string
        }
        Update: {
          application_id?: string
          consumed_at?: string | null
          expires_at?: string
          id?: never
          issued_at?: string
          revoked_at?: string | null
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "beta_registration_links_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "beta_applications"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_contract_confirmations: {
        Row: {
          accepted_at: string
          account_id: string
          confirmed_at: string | null
          contract_text: string
          email: string
          id: number
          immediate_start: boolean
          legal_version: string
          next_mail_attempt_at: string
          reference: string
          sent_at: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string
          account_id: string
          confirmed_at?: string | null
          contract_text: string
          email: string
          id?: never
          immediate_start: boolean
          legal_version: string
          next_mail_attempt_at?: string
          reference: string
          sent_at?: string | null
        }
        Update: {
          accepted_at?: string
          account_id?: string
          confirmed_at?: string | null
          contract_text?: string
          email?: string
          id?: never
          immediate_start?: boolean
          legal_version?: string
          next_mail_attempt_at?: string
          reference?: string
          sent_at?: string | null
        }
        Relationships: []
      }
      billing_promotions: {
        Row: {
          active: boolean
          cents_off: number | null
          code: string
          created_at: string
          created_by: string
          duration_months: number
          expires_at: string | null
          id: number
          new_only: boolean
          partner_id: number | null
          percent_off: number | null
          plan_keys: string[]
          redemption_limit: number | null
          request_id: string
          stripe_code_id: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          cents_off?: number | null
          code: string
          created_at?: string
          created_by: string
          duration_months: number
          expires_at?: string | null
          id?: never
          new_only: boolean
          partner_id?: number | null
          percent_off?: number | null
          plan_keys: string[]
          redemption_limit?: number | null
          request_id: string
          stripe_code_id?: string | null
        }
        Update: {
          active?: boolean
          cents_off?: number | null
          code?: string
          created_at?: string
          created_by?: string
          duration_months?: number
          expires_at?: string | null
          id?: never
          new_only?: boolean
          partner_id?: number | null
          percent_off?: number | null
          plan_keys?: string[]
          redemption_limit?: number | null
          request_id?: string
          stripe_code_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "billing_promotions_partner_id_fkey"
            columns: ["partner_id"]
            isOneToOne: false
            referencedRelation: "referral_partners"
            referencedColumns: ["id"]
          },
        ]
      }
      brands: {
        Row: {
          created_at: string
          id: string
          name: string
          name_key: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          name_key?: never
          workspace_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          name_key?: never
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "brands_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      business_events: {
        Row: {
          actor_id: string | null
          changes: NonNullable<Json>
          correlation_id: string
          created_at: string
          entity_id: string
          entity_type: string
          event_type: string
          id: string
          reason: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          changes?: NonNullable<Json>
          correlation_id?: string
          created_at?: string
          entity_id: string
          entity_type: string
          event_type: string
          id?: string
          reason?: string | null
          workspace_id: string
        }
        Update: {
          actor_id?: string | null
          changes?: NonNullable<Json>
          correlation_id?: string
          created_at?: string
          entity_id?: string
          entity_type?: string
          event_type?: string
          id?: string
          reason?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_events_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      carrier_configs: {
        Row: {
          created_at: string
          dhl_api_key: string | null
          dhl_ekp: string | null
          dhl_enabled: boolean
          hermes_api_key: string | null
          hermes_client_id: string | null
          hermes_enabled: boolean
          id: string
          sender_city: string | null
          sender_company: string | null
          sender_country: string | null
          sender_email: string | null
          sender_house_number: string | null
          sender_name: string | null
          sender_phone: string | null
          sender_postal_code: string | null
          sender_street: string | null
          updated_at: string
          use_company_address: boolean | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dhl_api_key?: string | null
          dhl_ekp?: string | null
          dhl_enabled?: boolean
          hermes_api_key?: string | null
          hermes_client_id?: string | null
          hermes_enabled?: boolean
          id?: string
          sender_city?: string | null
          sender_company?: string | null
          sender_country?: string | null
          sender_email?: string | null
          sender_house_number?: string | null
          sender_name?: string | null
          sender_phone?: string | null
          sender_postal_code?: string | null
          sender_street?: string | null
          updated_at?: string
          use_company_address?: boolean | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          dhl_api_key?: string | null
          dhl_ekp?: string | null
          dhl_enabled?: boolean
          hermes_api_key?: string | null
          hermes_client_id?: string | null
          hermes_enabled?: boolean
          id?: string
          sender_city?: string | null
          sender_company?: string | null
          sender_country?: string | null
          sender_email?: string | null
          sender_house_number?: string | null
          sender_name?: string | null
          sender_phone?: string | null
          sender_postal_code?: string | null
          sender_street?: string | null
          updated_at?: string
          use_company_address?: boolean | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "carrier_configs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_wallet_sessions: {
        Row: {
          current_cash: number
          estimated_total_resale: number
          id: string
          is_active: boolean
          items_count: number
          location_name: string | null
          start_cash: number
          started_at: string
          total_spent: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          current_cash?: number
          estimated_total_resale?: number
          id?: string
          is_active?: boolean
          items_count?: number
          location_name?: string | null
          start_cash?: number
          started_at?: string
          total_spent?: number
          workspace_id: string
        }
        Update: {
          current_cash?: number
          estimated_total_resale?: number
          id?: string
          is_active?: boolean
          items_count?: number
          location_name?: string | null
          start_cash?: number
          started_at?: string
          total_spent?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_wallet_sessions_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_product_groups: {
        Row: {
          created_at: string
          id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_product_groups_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_product_media: {
        Row: {
          alt_text: string | null
          catalog_product_id: string
          created_at: string
          file_name: string | null
          file_size: number | null
          id: string
          is_primary: boolean
          mime_type: string | null
          sort_order: number
          storage_path: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          alt_text?: string | null
          catalog_product_id: string
          created_at?: string
          file_name?: string | null
          file_size?: number | null
          id?: string
          is_primary?: boolean
          mime_type?: string | null
          sort_order?: number
          storage_path: string
          workspace_id: string
        }
        Update: {
          alt_text?: string | null
          catalog_product_id?: string
          created_at?: string
          file_name?: string | null
          file_size?: number | null
          id?: string
          is_primary?: boolean
          mime_type?: string | null
          sort_order?: number
          storage_path?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_product_media_workspace_id_catalog_product_id_fkey"
            columns: ["workspace_id", "catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "catalog_product_media_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_products: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          brand: string | null
          brand_id: string | null
          category: string | null
          category_id: string | null
          color: string | null
          condition: string | null
          condition_notes: string | null
          created_at: string
          description: string | null
          ean: string | null
          id: string
          is_public_store: boolean
          listing_price: number | null
          material: string | null
          model: string | null
          seo_description: string | null
          seo_title: string | null
          size: string | null
          sku: string | null
          title: string
          tracking_mode: string
          updated_at: string
          url_handle: string | null
          variant_group_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          brand?: string | null
          brand_id?: string | null
          category?: string | null
          category_id?: string | null
          color?: string | null
          condition?: string | null
          condition_notes?: string | null
          created_at?: string
          description?: string | null
          ean?: string | null
          id?: string
          is_public_store?: boolean
          listing_price?: number | null
          material?: string | null
          model?: string | null
          seo_description?: string | null
          seo_title?: string | null
          size?: string | null
          sku?: string | null
          title: string
          tracking_mode?: string
          updated_at?: string
          url_handle?: string | null
          variant_group_id?: string | null
          workspace_id: string
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          brand?: string | null
          brand_id?: string | null
          category?: string | null
          category_id?: string | null
          color?: string | null
          condition?: string | null
          condition_notes?: string | null
          created_at?: string
          description?: string | null
          ean?: string | null
          id?: string
          is_public_store?: boolean
          listing_price?: number | null
          material?: string | null
          model?: string | null
          seo_description?: string | null
          seo_title?: string | null
          size?: string | null
          sku?: string | null
          title?: string
          tracking_mode?: string
          updated_at?: string
          url_handle?: string | null
          variant_group_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_products_variant_group_fkey"
            columns: ["workspace_id", "variant_group_id"]
            isOneToOne: false
            referencedRelation: "catalog_product_groups"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "catalog_products_workspace_brand_fkey"
            columns: ["workspace_id", "brand_id"]
            isOneToOne: false
            referencedRelation: "brands"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "catalog_products_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      cloud_beta_subscriptions: {
        Row: {
          account_id: string | null
          addon_seats: number | null
          attempt_started_at: string
          cancels_at: string | null
          checkout_attempt: string
          checkout_session_id: string | null
          customer_id: string | null
          first_paid_at: string | null
          id: number
          paid_from: string | null
          paid_until: string | null
          period_credit_granted: number | null
          plan_key: string
          reconciled_at: string | null
          revision: number
          scheduled_plan_key: string | null
          seats: number
          subscription_id: string | null
          subscription_status: string
          workspace_id: string | null
          account_beta_has_access: boolean | null
          account_cloud_addon_seats: number | null
          account_cloud_addons: {
            cancels_at: string
            change_id: string
            paid_until: string
            quantity: number
          } | null
          account_subscription_new_included_limit: number | null
        }
        ComputedFields:
          | "account_beta_has_access"
          | "account_cloud_addon_seats"
          | "account_cloud_addons"
          | "account_subscription_new_included_limit"
        Insert: {
          account_id?: string | null
          addon_seats?: number | null
          attempt_started_at?: string
          cancels_at?: string | null
          checkout_attempt?: string
          checkout_session_id?: string | null
          customer_id?: string | null
          first_paid_at?: string | null
          id?: never
          paid_from?: string | null
          paid_until?: string | null
          period_credit_granted?: number | null
          plan_key?: string
          reconciled_at?: string | null
          revision?: number
          scheduled_plan_key?: string | null
          seats?: number
          subscription_id?: string | null
          subscription_status?: string
          workspace_id?: string | null
        }
        Update: {
          account_id?: string | null
          addon_seats?: number | null
          attempt_started_at?: string
          cancels_at?: string | null
          checkout_attempt?: string
          checkout_session_id?: string | null
          customer_id?: string | null
          first_paid_at?: string | null
          id?: never
          paid_from?: string | null
          paid_until?: string | null
          period_credit_granted?: number | null
          plan_key?: string
          reconciled_at?: string | null
          revision?: number
          scheduled_plan_key?: string | null
          seats?: number
          subscription_id?: string | null
          subscription_status?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cloud_beta_subscriptions_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      cloud_beta_webhook_receipts: {
        Row: {
          event_id: string
          id: number
          received_at: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          id?: never
          received_at?: string
        }
        Update: {
          event_id?: string
          id?: never
          received_at?: string
        }
        Relationships: []
      }
      community_chat_actions: {
        Row: {
          case_id: number
          created_at: string
          ends_at: string | null
          id: number
          kind: string
          operator_id: string | null
          reason: string
          revoked_at: string | null
        }
        ComputedFields: never
        Insert: {
          case_id: number
          created_at?: string
          ends_at?: string | null
          id?: never
          kind: string
          operator_id?: string | null
          reason: string
          revoked_at?: string | null
        }
        Update: {
          case_id?: number
          created_at?: string
          ends_at?: string | null
          id?: never
          kind?: string
          operator_id?: string | null
          reason?: string
          revoked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "community_chat_actions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "community_chat_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      community_chat_cases: {
        Row: {
          author_id: string
          check_basis: string | null
          checked_at: string | null
          checked_by: string | null
          created_at: string
          decided_at: string | null
          decision: string | null
          id: number
          is_direct: boolean
          message_id: number
          notified_at: string | null
          original_body: string | null
          sent_at: string
          community_case_held: boolean | null
          community_chat_case_summary: Json | null
        }
        ComputedFields: "community_case_held" | "community_chat_case_summary"
        Insert: {
          author_id: string
          check_basis?: string | null
          checked_at?: string | null
          checked_by?: string | null
          created_at?: string
          decided_at?: string | null
          decision?: string | null
          id?: never
          is_direct: boolean
          message_id: number
          notified_at?: string | null
          original_body?: string | null
          sent_at: string
        }
        Update: {
          author_id?: string
          check_basis?: string | null
          checked_at?: string | null
          checked_by?: string | null
          created_at?: string
          decided_at?: string | null
          decision?: string | null
          id?: never
          is_direct?: boolean
          message_id?: number
          notified_at?: string | null
          original_body?: string | null
          sent_at?: string
        }
        Relationships: []
      }
      community_chat_mentions: {
        Row: {
          id: number
          message_id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          message_id: number
          user_id: string
        }
        Update: {
          id?: never
          message_id?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "community_chat_mentions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "community_chat_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      community_chat_messages: {
        Row: {
          author_id: string
          body: string
          client_id: string
          created_at: string
          hidden_at: string | null
          id: number
          reply_id: number | null
        }
        ComputedFields: never
        Insert: {
          author_id: string
          body: string
          client_id: string
          created_at?: string
          hidden_at?: string | null
          id?: never
          reply_id?: number | null
        }
        Update: {
          author_id?: string
          body?: string
          client_id?: string
          created_at?: string
          hidden_at?: string | null
          id?: never
          reply_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "community_chat_messages_reply_id_fkey"
            columns: ["reply_id"]
            isOneToOne: false
            referencedRelation: "community_chat_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      community_chat_reports: {
        Row: {
          body: string
          case_id: number
          created_at: string
          id: number
          reason: string
          reporter_id: string | null
        }
        ComputedFields: never
        Insert: {
          body: string
          case_id: number
          created_at?: string
          id?: never
          reason: string
          reporter_id?: string | null
        }
        Update: {
          body?: string
          case_id?: number
          created_at?: string
          id?: never
          reason?: string
          reporter_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "community_chat_reports_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "community_chat_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      community_cleanup_runs: {
        Row: {
          id: number
          run_day: string
          started_at: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          run_day: string
          started_at?: string
        }
        Update: {
          id?: never
          run_day?: string
          started_at?: string
        }
        Relationships: []
      }
      community_direct_chats: {
        Row: {
          first_blocked: boolean
          first_id: string
          first_read: number
          id: number
          requester_id: string | null
          second_blocked: boolean
          second_id: string
          second_read: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          first_blocked?: boolean
          first_id: string
          first_read?: number
          id?: never
          requester_id?: string | null
          second_blocked?: boolean
          second_id: string
          second_read?: number
          status?: string
          updated_at?: string
        }
        Update: {
          first_blocked?: boolean
          first_id?: string
          first_read?: number
          id?: never
          requester_id?: string | null
          second_blocked?: boolean
          second_id?: string
          second_read?: number
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      community_direct_messages: {
        Row: {
          author_id: string
          body: string
          chat_id: number
          client_id: string
          created_at: string
          id: number
        }
        ComputedFields: never
        Insert: {
          author_id: string
          body: string
          chat_id: number
          client_id: string
          created_at?: string
          id?: never
        }
        Update: {
          author_id?: string
          body?: string
          chat_id?: number
          client_id?: string
          created_at?: string
          id?: never
        }
        Relationships: [
          {
            foreignKeyName: "community_direct_messages_chat_id_fkey"
            columns: ["chat_id"]
            isOneToOne: false
            referencedRelation: "community_direct_chats"
            referencedColumns: ["id"]
          },
        ]
      }
      community_limits: {
        Row: {
          actions: number
          id: number
          scope: string
          started_at: string
          user_id: string
          window_seconds: number
        }
        ComputedFields: never
        Insert: {
          actions?: number
          id?: never
          scope: string
          started_at?: string
          user_id: string
          window_seconds?: number
        }
        Update: {
          actions?: number
          id?: never
          scope?: string
          started_at?: string
          user_id?: string
          window_seconds?: number
        }
        Relationships: []
      }
      community_notifications: {
        Row: {
          created_at: string
          entity: string
          hidden: boolean
          id: number
          kind: string
          message_id: number | null
          read_at: string | null
          recipient_id: string
          target: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          entity: string
          hidden?: boolean
          id?: never
          kind: string
          message_id?: number | null
          read_at?: string | null
          recipient_id: string
          target: string
        }
        Update: {
          created_at?: string
          entity?: string
          hidden?: boolean
          id?: never
          kind?: string
          message_id?: number | null
          read_at?: string | null
          recipient_id?: string
          target?: string
        }
        Relationships: []
      }
      community_profiles: {
        Row: {
          display_name: string
          handle: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          display_name: string
          handle: string
          user_id: string
        }
        Update: {
          display_name?: string
          handle?: string
          user_id?: string
        }
        Relationships: []
      }
      customer_extras: {
        Row: {
          account_id: string
          created_at: string
          created_by: string
          expires_at: string | null
          id: number
          kind: string
          note: string
          quantity: number
          request_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          created_at?: string
          created_by: string
          expires_at?: string | null
          id?: never
          kind: string
          note: string
          quantity: number
          request_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string
          expires_at?: string | null
          id?: never
          kind?: string
          note?: string
          quantity?: number
          request_id?: string
        }
        Relationships: []
      }
      ebay_article_mappings: {
        Row: {
          catalog_product_id: string | null
          environment: string
          external_account_id: string
          id: string
          inventory_item_id: string | null
          listing_id: string
          updated_at: string
          updated_by: string | null
          variation_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          catalog_product_id?: string | null
          environment: string
          external_account_id: string
          id?: string
          inventory_item_id?: string | null
          listing_id: string
          updated_at?: string
          updated_by?: string | null
          variation_id?: string | null
          workspace_id: string
        }
        Update: {
          catalog_product_id?: string | null
          environment?: string
          external_account_id?: string
          id?: string
          inventory_item_id?: string | null
          listing_id?: string
          updated_at?: string
          updated_by?: string | null
          variation_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_article_mappings_workspace_id_catalog_product_id_fkey"
            columns: ["workspace_id", "catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "ebay_article_mappings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ebay_article_mappings_workspace_id_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["workspace_id", "inventory_item_id"]
          },
          {
            foreignKeyName: "ebay_article_mappings_workspace_id_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      ebay_authorization_states: {
        Row: {
          authorization_version: number
          connection_id: string
          expires_at: string
          id: string
          state_hash: string
        }
        ComputedFields: never
        Insert: {
          authorization_version: number
          connection_id: string
          expires_at?: string
          id?: string
          state_hash: string
        }
        Update: {
          authorization_version?: number
          connection_id?: string
          expires_at?: string
          id?: string
          state_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_authorization_states_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "ebay_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_cache_scans: {
        Row: {
          baseline_to: string | null
          completed_at: string | null
          environment: string
          expected_total: number | null
          external_account_id: string
          generation: string
          id: number
          kind: string
          last_error: string | null
          lease_connection_id: string | null
          lease_expires_at: string | null
          lease_operation_id: string | null
          lease_version: number | null
          next_due_at: string
          next_offset: number
          seen_count: number
          watermark: string | null
          window_from: string | null
          window_to: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          baseline_to?: string | null
          completed_at?: string | null
          environment: string
          expected_total?: number | null
          external_account_id: string
          generation?: string
          id?: never
          kind: string
          last_error?: string | null
          lease_connection_id?: string | null
          lease_expires_at?: string | null
          lease_operation_id?: string | null
          lease_version?: number | null
          next_due_at?: string
          next_offset?: number
          seen_count?: number
          watermark?: string | null
          window_from?: string | null
          window_to?: string | null
          workspace_id: string
        }
        Update: {
          baseline_to?: string | null
          completed_at?: string | null
          environment?: string
          expected_total?: number | null
          external_account_id?: string
          generation?: string
          id?: never
          kind?: string
          last_error?: string | null
          lease_connection_id?: string | null
          lease_expires_at?: string | null
          lease_operation_id?: string | null
          lease_version?: number | null
          next_due_at?: string
          next_offset?: number
          seen_count?: number
          watermark?: string | null
          window_from?: string | null
          window_to?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_cache_scans_lease_connection_id_fkey"
            columns: ["lease_connection_id"]
            isOneToOne: false
            referencedRelation: "ebay_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ebay_cache_scans_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_cached_listings: {
        Row: {
          active: boolean
          environment: string
          external_account_id: string
          id: number
          listing: NonNullable<Json>
          listing_id: string
          observed_at: string
          seen_generation: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          environment: string
          external_account_id: string
          id?: never
          listing: NonNullable<Json>
          listing_id: string
          observed_at?: string
          seen_generation: string
          workspace_id: string
        }
        Update: {
          active?: boolean
          environment?: string
          external_account_id?: string
          id?: never
          listing?: NonNullable<Json>
          listing_id?: string
          observed_at?: string
          seen_generation?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_cached_listings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_cached_orders: {
        Row: {
          auto_prepare: boolean
          created_at: string
          environment: string
          external_account_id: string
          first_seen_at: string
          id: number
          last_scanned_payment_status: string | null
          modified_at: string | null
          observed_at: string
          order_id: string
          seen_generation: string | null
          source: NonNullable<Json>
          source_key: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          auto_prepare?: boolean
          created_at: string
          environment: string
          external_account_id: string
          first_seen_at?: string
          id?: never
          last_scanned_payment_status?: string | null
          modified_at?: string | null
          observed_at?: string
          order_id: string
          seen_generation?: string | null
          source: NonNullable<Json>
          source_key: string
          workspace_id: string
        }
        Update: {
          auto_prepare?: boolean
          created_at?: string
          environment?: string
          external_account_id?: string
          first_seen_at?: string
          id?: never
          last_scanned_payment_status?: string | null
          modified_at?: string | null
          observed_at?: string
          order_id?: string
          seen_generation?: string | null
          source?: NonNullable<Json>
          source_key?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_cached_orders_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_connections: {
        Row: {
          authorization_version: number
          created_at: string
          environment: string
          external_account_id: string | null
          id: string
          last_read_at: string | null
          operation_expires_at: string | null
          operation_id: string | null
          status: string
          updated_at: string
          user_id: string
          username: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          authorization_version?: number
          created_at?: string
          environment: string
          external_account_id?: string | null
          id?: string
          last_read_at?: string | null
          operation_expires_at?: string | null
          operation_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
          username?: string | null
          workspace_id: string
        }
        Update: {
          authorization_version?: number
          created_at?: string
          environment?: string
          external_account_id?: string | null
          id?: string
          last_read_at?: string | null
          operation_expires_at?: string | null
          operation_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          username?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_connections_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_credentials: {
        Row: {
          encrypted_tokens: string
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          encrypted_tokens: string
          id: string
          updated_at?: string
        }
        Update: {
          encrypted_tokens?: string
          id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_credentials_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "ebay_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_order_bookings: {
        Row: {
          environment: string
          id: string
          reason: string | null
          recorded_at: string
          recorded_by: string | null
          sale_id: string | null
          source_key: string
          source_lines: NonNullable<Json>
          status: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          environment: string
          id?: string
          reason?: string | null
          recorded_at?: string
          recorded_by?: string | null
          sale_id?: string | null
          source_key: string
          source_lines?: NonNullable<Json>
          status: string
          workspace_id: string
        }
        Update: {
          environment?: string
          id?: string
          reason?: string | null
          recorded_at?: string
          recorded_by?: string | null
          sale_id?: string | null
          source_key?: string
          source_lines?: NonNullable<Json>
          status?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_order_bookings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ebay_order_bookings_workspace_id_sale_id_fkey"
            columns: ["workspace_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      ebay_order_observations: {
        Row: {
          created_at: string
          environment: string
          external_account_id: string
          id: number
          observed_at: string
          order_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at: string
          environment: string
          external_account_id: string
          id?: never
          observed_at?: string
          order_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          environment?: string
          external_account_id?: string
          id?: never
          observed_at?: string
          order_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_order_observations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_order_observer_scans: {
        Row: {
          authorization_version: number
          baseline_to: string | null
          connection_id: string
          environment: string
          external_account_id: string
          id: number
          next_due_at: string
          next_offset: number
          watermark: string | null
          window_from: string | null
          window_to: string | null
        }
        ComputedFields: never
        Insert: {
          authorization_version: number
          baseline_to?: string | null
          connection_id: string
          environment: string
          external_account_id: string
          id?: never
          next_due_at?: string
          next_offset?: number
          watermark?: string | null
          window_from?: string | null
          window_to?: string | null
        }
        Update: {
          authorization_version?: number
          baseline_to?: string | null
          connection_id?: string
          environment?: string
          external_account_id?: string
          id?: never
          next_due_at?: string
          next_offset?: number
          watermark?: string | null
          window_from?: string | null
          window_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ebay_order_observer_scans_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "ebay_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_order_snapshots: {
        Row: {
          authorization_version: number
          booking_ready: boolean
          connection_id: string
          created_at: string
          environment: string
          expires_at: string
          external_account_id: string
          id: string
          review_hash: string
          source: NonNullable<Json>
          source_key: string
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          authorization_version: number
          booking_ready?: boolean
          connection_id: string
          created_at?: string
          environment: string
          expires_at: string
          external_account_id: string
          id?: string
          review_hash: string
          source: NonNullable<Json>
          source_key: string
          user_id: string
          workspace_id: string
        }
        Update: {
          authorization_version?: number
          booking_ready?: boolean
          connection_id?: string
          created_at?: string
          environment?: string
          expires_at?: string
          external_account_id?: string
          id?: string
          review_hash?: string
          source?: NonNullable<Json>
          source_key?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_order_snapshots_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "ebay_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ebay_order_snapshots_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_sale_drafts: {
        Row: {
          assignments: NonNullable<Json>
          costs: NonNullable<Json>
          costs_origin: string
          created_at: string
          environment: string
          external_account_id: string
          id: string
          order_id: string
          requires_explicit_preparation: boolean
          resolution_reason: string | null
          sale_id: string | null
          source: NonNullable<Json>
          source_key: string
          state: string
          updated_at: string
          workspace_id: string
          ebay_sale_draft_json: Json | null
        }
        ComputedFields: "ebay_sale_draft_json"
        Insert: {
          assignments?: NonNullable<Json>
          costs?: NonNullable<Json>
          costs_origin?: string
          created_at?: string
          environment: string
          external_account_id: string
          id?: string
          order_id: string
          requires_explicit_preparation?: boolean
          resolution_reason?: string | null
          sale_id?: string | null
          source: NonNullable<Json>
          source_key: string
          state: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          assignments?: NonNullable<Json>
          costs?: NonNullable<Json>
          costs_origin?: string
          created_at?: string
          environment?: string
          external_account_id?: string
          id?: string
          order_id?: string
          requires_explicit_preparation?: boolean
          resolution_reason?: string | null
          sale_id?: string | null
          source?: NonNullable<Json>
          source_key?: string
          state?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_sale_drafts_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ebay_sale_drafts_workspace_id_sale_id_fkey"
            columns: ["workspace_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      ebay_sale_notification_receipts: {
        Row: {
          dismissed_at: string | null
          event_id: number
          id: number
          read_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          dismissed_at?: string | null
          event_id: number
          id?: never
          read_at?: string | null
          user_id: string
        }
        Update: {
          dismissed_at?: string | null
          event_id?: number
          id?: never
          read_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_sale_notification_receipts_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "ebay_sale_notifications"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_sale_notifications: {
        Row: {
          created_at: string
          environment: string
          external_account_id: string
          id: number
          order_id: string
          source_key: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          environment: string
          external_account_id: string
          id?: never
          order_id: string
          source_key: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          environment?: string
          external_account_id?: string
          id?: never
          order_id?: string
          source_key?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_sale_notifications_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ebay_sale_reservations: {
        Row: {
          created_at: string
          draft_id: string
          id: number
          inventory_item_id: string | null
          previous_status: string | null
          quantity: number
          released_at: string | null
          stock_lot_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          draft_id: string
          id?: never
          inventory_item_id?: string | null
          previous_status?: string | null
          quantity: number
          released_at?: string | null
          stock_lot_id?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          draft_id?: string
          id?: never
          inventory_item_id?: string | null
          previous_status?: string | null
          quantity?: number
          released_at?: string | null
          stock_lot_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ebay_sale_reservations_workspace_id_draft_id_fkey"
            columns: ["workspace_id", "draft_id"]
            isOneToOne: false
            referencedRelation: "ebay_sale_drafts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "ebay_sale_reservations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ebay_sale_reservations_workspace_id_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["workspace_id", "inventory_item_id"]
          },
          {
            foreignKeyName: "ebay_sale_reservations_workspace_id_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "ebay_sale_reservations_workspace_id_stock_lot_id_fkey"
            columns: ["workspace_id", "stock_lot_id"]
            isOneToOne: false
            referencedRelation: "stock_lots"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      email_confirmations: {
        Row: {
          id: string
          invoice_number: string | null
          order_number: string | null
          recipient_email: string
          recipient_name: string
          sent_at: string
          status: string
          subject: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          invoice_number?: string | null
          order_number?: string | null
          recipient_email: string
          recipient_name: string
          sent_at?: string
          status?: string
          subject: string
          workspace_id: string
        }
        Update: {
          id?: string
          invoice_number?: string | null
          order_number?: string | null
          recipient_email?: string
          recipient_name?: string
          sent_at?: string
          status?: string
          subject?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_confirmations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_categories: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          is_archived: boolean
          is_default: boolean
          name: string
          sort_order: number
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          is_archived?: boolean
          is_default?: boolean
          name: string
          sort_order?: number
          updated_at?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          is_archived?: boolean
          is_default?: boolean
          name?: string
          sort_order?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_categories_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_documents: {
        Row: {
          created_at: string
          created_by: string | null
          document_type: string
          expense_id: string
          file_size: number
          id: string
          mime_type: string
          original_file_name: string
          storage_path: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          document_type: string
          expense_id: string
          file_size: number
          id?: string
          mime_type: string
          original_file_name: string
          storage_path: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          document_type?: string
          expense_id?: string
          file_size?: number
          id?: string
          mime_type?: string
          original_file_name?: string
          storage_path?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_documents_workspace_id_expense_id_fkey"
            columns: ["workspace_id", "expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "expense_documents_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_recurring_rules: {
        Row: {
          category_id: string
          created_at: string
          created_by: string | null
          end_date: string | null
          frequency: string
          gross_amount: number
          id: string
          is_active: boolean
          notes: string | null
          quantity: number
          start_date: string
          title: string
          updated_at: string
          vat_rate: number | null
          vendor_name: string | null
          workspace_id: string
          expense_recurring_rule_audit_values: Json | null
        }
        ComputedFields: "expense_recurring_rule_audit_values"
        Insert: {
          category_id: string
          created_at?: string
          created_by?: string | null
          end_date?: string | null
          frequency: string
          gross_amount: number
          id?: string
          is_active?: boolean
          notes?: string | null
          quantity?: number
          start_date: string
          title: string
          updated_at?: string
          vat_rate?: number | null
          vendor_name?: string | null
          workspace_id: string
        }
        Update: {
          category_id?: string
          created_at?: string
          created_by?: string | null
          end_date?: string | null
          frequency?: string
          gross_amount?: number
          id?: string
          is_active?: boolean
          notes?: string | null
          quantity?: number
          start_date?: string
          title?: string
          updated_at?: string
          vat_rate?: number | null
          vendor_name?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_recurring_rules_workspace_id_category_id_fkey"
            columns: ["workspace_id", "category_id"]
            isOneToOne: false
            referencedRelation: "expense_categories"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "expense_recurring_rules_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          category_id: string
          created_at: string
          created_by: string | null
          deleted_at: string | null
          due_date: string | null
          expense_date: string
          gross_amount: number
          id: string
          notes: string | null
          occurrence_date: string | null
          payment_date: string | null
          quantity: number
          recurring_rule_id: string | null
          status: string
          title: string
          updated_at: string
          vat_rate: number | null
          vendor_name: string | null
          workspace_id: string
          expense_audit_values: Json | null
        }
        ComputedFields: "expense_audit_values"
        Insert: {
          category_id: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          due_date?: string | null
          expense_date: string
          gross_amount: number
          id?: string
          notes?: string | null
          occurrence_date?: string | null
          payment_date?: string | null
          quantity?: number
          recurring_rule_id?: string | null
          status: string
          title: string
          updated_at?: string
          vat_rate?: number | null
          vendor_name?: string | null
          workspace_id: string
        }
        Update: {
          category_id?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          due_date?: string | null
          expense_date?: string
          gross_amount?: number
          id?: string
          notes?: string | null
          occurrence_date?: string | null
          payment_date?: string | null
          quantity?: number
          recurring_rule_id?: string | null
          status?: string
          title?: string
          updated_at?: string
          vat_rate?: number | null
          vendor_name?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expenses_workspace_id_category_id_fkey"
            columns: ["workspace_id", "category_id"]
            isOneToOne: false
            referencedRelation: "expense_categories"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "expenses_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_workspace_id_recurring_rule_id_fkey"
            columns: ["workspace_id", "recurring_rule_id"]
            isOneToOne: false
            referencedRelation: "expense_recurring_rules"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      feedback_events: {
        Row: {
          actor_id: string | null
          body: string | null
          created_at: string
          id: number
          kind: string
          post_id: number
          value: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          body?: string | null
          created_at?: string
          id?: never
          kind: string
          post_id: number
          value?: string | null
        }
        Update: {
          actor_id?: string | null
          body?: string | null
          created_at?: string
          id?: never
          kind?: string
          post_id?: number
          value?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "feedback_events_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "feedback_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback_posts: {
        Row: {
          answer: string | null
          answered_by: string | null
          assigned_to: string | null
          body: string
          created_at: string
          hidden: boolean
          id: number
          kind: string
          merged_into: number | null
          retired_at: string | null
          status: string
          title: string
          user_id: string | null
          community_post_held: boolean | null
        }
        ComputedFields: "community_post_held"
        Insert: {
          answer?: string | null
          answered_by?: string | null
          assigned_to?: string | null
          body: string
          created_at?: string
          hidden?: boolean
          id?: never
          kind: string
          merged_into?: number | null
          retired_at?: string | null
          status?: string
          title: string
          user_id?: string | null
        }
        Update: {
          answer?: string | null
          answered_by?: string | null
          assigned_to?: string | null
          body?: string
          created_at?: string
          hidden?: boolean
          id?: never
          kind?: string
          merged_into?: number | null
          retired_at?: string | null
          status?: string
          title?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "feedback_posts_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "feedback_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback_reports: {
        Row: {
          body: string
          id: number
          post_id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          id?: never
          post_id: number
          user_id: string
        }
        Update: {
          body?: string
          id?: never
          post_id?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feedback_reports_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "feedback_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback_views: {
        Row: {
          id: number
          post_id: number
          seen_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          post_id: number
          seen_at?: string
          user_id: string
        }
        Update: {
          id?: never
          post_id?: number
          seen_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feedback_views_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "feedback_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback_votes: {
        Row: {
          id: number
          post_id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          post_id: number
          user_id: string
        }
        Update: {
          id?: never
          post_id?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feedback_votes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "feedback_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_close_reviews: {
        Row: {
          accounts: NonNullable<Json>
          decisions: NonNullable<Json>
          id: number
          revision: number
          updated_at: string
          updated_by: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          accounts?: NonNullable<Json>
          decisions?: NonNullable<Json>
          id?: never
          revision: number
          updated_at?: string
          updated_by?: string
          workspace_id: string
        }
        Update: {
          accounts?: NonNullable<Json>
          decisions?: NonNullable<Json>
          id?: never
          revision?: number
          updated_at?: string
          updated_by?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "financial_close_reviews_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_items: {
        Row: {
          allocated_purchase_cost: number | null
          archived_at: string | null
          archived_by: string | null
          brand: string | null
          brand_id: string | null
          category: string | null
          category_id: string | null
          condition: string
          created_at: string
          description: string | null
          dimension_height_cm: number | null
          dimension_length_cm: number | null
          dimension_width_cm: number | null
          ean: string | null
          expected_value: number | null
          id: string
          is_public_store: boolean
          model: string | null
          purchase_id: string | null
          purchase_line_id: string | null
          sku: string | null
          source_package_line_id: string | null
          status: string
          stock_removed_at: string | null
          tax_mode_override: string | null
          tax_purchase_cost: number | null
          title: string
          updated_at: string
          weight_g: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          allocated_purchase_cost?: number | null
          archived_at?: string | null
          archived_by?: string | null
          brand?: string | null
          brand_id?: string | null
          category?: string | null
          category_id?: string | null
          condition?: string
          created_at?: string
          description?: string | null
          dimension_height_cm?: number | null
          dimension_length_cm?: number | null
          dimension_width_cm?: number | null
          ean?: string | null
          expected_value?: number | null
          id?: string
          is_public_store?: boolean
          model?: string | null
          purchase_id?: string | null
          purchase_line_id?: string | null
          sku?: string | null
          source_package_line_id?: string | null
          status?: string
          stock_removed_at?: string | null
          tax_mode_override?: string | null
          tax_purchase_cost?: number | null
          title: string
          updated_at?: string
          weight_g?: number | null
          workspace_id: string
        }
        Update: {
          allocated_purchase_cost?: number | null
          archived_at?: string | null
          archived_by?: string | null
          brand?: string | null
          brand_id?: string | null
          category?: string | null
          category_id?: string | null
          condition?: string
          created_at?: string
          description?: string | null
          dimension_height_cm?: number | null
          dimension_length_cm?: number | null
          dimension_width_cm?: number | null
          ean?: string | null
          expected_value?: number | null
          id?: string
          is_public_store?: boolean
          model?: string | null
          purchase_id?: string | null
          purchase_line_id?: string | null
          sku?: string | null
          source_package_line_id?: string | null
          status?: string
          stock_removed_at?: string | null
          tax_mode_override?: string | null
          tax_purchase_cost?: number | null
          title?: string
          updated_at?: string
          weight_g?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_items_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_items_package_origin_fkey"
            columns: ["workspace_id", "source_package_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_lines"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "inventory_items_purchase_id_fkey"
            columns: ["workspace_id", "purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "inventory_items_purchase_line_id_fkey"
            columns: ["purchase_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_items_workspace_brand_fkey"
            columns: ["workspace_id", "brand_id"]
            isOneToOne: false
            referencedRelation: "brands"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "inventory_items_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_items_workspace_purchase_line_fkey"
            columns: ["workspace_id", "purchase_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_lines"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      inventory_reconciliation_events: {
        Row: {
          actor_id: string
          created_at: string
          event_type: string
          id: string
          inventory_item_id: string
          new_status: string
          previous_status: string
          reason: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          created_at?: string
          event_type: string
          id?: string
          inventory_item_id: string
          new_status: string
          previous_status: string
          reason: string
          workspace_id: string
        }
        Update: {
          actor_id?: string
          created_at?: string
          event_type?: string
          id?: string
          inventory_item_id?: string
          new_status?: string
          previous_status?: string
          reason?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_reconciliation_even_workspace_id_inventory_item__fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["workspace_id", "inventory_item_id"]
          },
          {
            foreignKeyName: "inventory_reconciliation_even_workspace_id_inventory_item__fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "inventory_reconciliation_events_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_items: {
        Row: {
          condition: string | null
          id: string
          invoice_id: string
          quantity: number
          sku: string | null
          title: string
          total_price: number
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          condition?: string | null
          id?: string
          invoice_id: string
          quantity?: number
          sku?: string | null
          title: string
          total_price?: number
          unit_price?: number
        }
        Update: {
          condition?: string | null
          id?: string
          invoice_id?: string
          quantity?: number
          sku?: string | null
          title?: string
          total_price?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          buyer: NonNullable<Json>
          created_at: string
          delivery_date: string
          id: string
          invoice_date: string
          invoice_number: string
          notes: string | null
          order_number: string
          payment_due_date: string | null
          payment_method: string | null
          payment_status: string
          sale_id: string | null
          seller: NonNullable<Json>
          shipping_cost: number
          store_order_id: string | null
          subtotal: number
          tax_clause: string | null
          tax_mode: string
          total: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          buyer?: NonNullable<Json>
          created_at?: string
          delivery_date?: string
          id?: string
          invoice_date?: string
          invoice_number: string
          notes?: string | null
          order_number: string
          payment_due_date?: string | null
          payment_method?: string | null
          payment_status?: string
          sale_id?: string | null
          seller?: NonNullable<Json>
          shipping_cost?: number
          store_order_id?: string | null
          subtotal?: number
          tax_clause?: string | null
          tax_mode?: string
          total?: number
          workspace_id: string
        }
        Update: {
          buyer?: NonNullable<Json>
          created_at?: string
          delivery_date?: string
          id?: string
          invoice_date?: string
          invoice_number?: string
          notes?: string | null
          order_number?: string
          payment_due_date?: string | null
          payment_method?: string | null
          payment_status?: string
          sale_id?: string | null
          seller?: NonNullable<Json>
          shipping_cost?: number
          store_order_id?: string | null
          subtotal?: number
          tax_clause?: string | null
          tax_mode?: string
          total?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_workspace_sale_fkey"
            columns: ["workspace_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "invoices_workspace_store_order_fkey"
            columns: ["workspace_id", "store_order_id"]
            isOneToOne: false
            referencedRelation: "store_orders"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      item_costs: {
        Row: {
          amount: number
          created_at: string
          description: string | null
          id: string
          inventory_item_id: string
          type: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          description?: string | null
          id?: string
          inventory_item_id: string
          type: string
        }
        Update: {
          amount?: number
          created_at?: string
          description?: string | null
          id?: string
          inventory_item_id?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "item_costs_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["inventory_item_id"]
          },
          {
            foreignKeyName: "item_costs_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
        ]
      }
      item_media: {
        Row: {
          created_at: string
          file_name: string | null
          file_size: number | null
          id: string
          inventory_item_id: string
          is_primary: boolean
          mime_type: string | null
          storage_path: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_name?: string | null
          file_size?: number | null
          id?: string
          inventory_item_id: string
          is_primary?: boolean
          mime_type?: string | null
          storage_path: string
        }
        Update: {
          created_at?: string
          file_name?: string | null
          file_size?: number | null
          id?: string
          inventory_item_id?: string
          is_primary?: boolean
          mime_type?: string | null
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "item_media_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["inventory_item_id"]
          },
          {
            foreignKeyName: "item_media_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
        ]
      }
      kleinanzeigen_connections: {
        Row: {
          account_type: string
          created_at: string
          created_by: string
          display_name: string
          external_account_id: string
          id: number
          last_synced_at: string | null
          quota_observed_at: string | null
          quota_used: number | null
          status: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          account_type: string
          created_at?: string
          created_by: string
          display_name: string
          external_account_id: string
          id?: never
          last_synced_at?: string | null
          quota_observed_at?: string | null
          quota_used?: number | null
          status?: string
          workspace_id: string
        }
        Update: {
          account_type?: string
          created_at?: string
          created_by?: string
          display_name?: string
          external_account_id?: string
          id?: never
          last_synced_at?: string | null
          quota_observed_at?: string | null
          quota_used?: number | null
          status?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kleinanzeigen_connections_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      kleinanzeigen_form_schemas: {
        Row: {
          category_path: string
          connection_id: number
          grant_generation: number
          id: number
          observed_at: string
          provider_schema: NonNullable<Json>
          schema_revision: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          category_path: string
          connection_id: number
          grant_generation: number
          id?: never
          observed_at: string
          provider_schema: NonNullable<Json>
          schema_revision: string
          workspace_id: string
        }
        Update: {
          category_path?: string
          connection_id?: number
          grant_generation?: number
          id?: never
          observed_at?: string
          provider_schema?: NonNullable<Json>
          schema_revision?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kleinanzeigen_form_schemas_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "kleinanzeigen_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      kleinanzeigen_local_grants: {
        Row: {
          approved_by: string
          can_publish: boolean
          connection_id: number
          expires_at: string
          grant_generation: number
          id: number
          installation_id: string
          last_seen_at: string | null
          revoked_at: string | null
          token_hash: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          approved_by: string
          can_publish?: boolean
          connection_id: number
          expires_at: string
          grant_generation?: number
          id?: never
          installation_id: string
          last_seen_at?: string | null
          revoked_at?: string | null
          token_hash: string
          workspace_id: string
        }
        Update: {
          approved_by?: string
          can_publish?: boolean
          connection_id?: number
          expires_at?: string
          grant_generation?: number
          id?: never
          installation_id?: string
          last_seen_at?: string | null
          revoked_at?: string | null
          token_hash?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kleinanzeigen_local_grants_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "kleinanzeigen_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      kleinanzeigen_publication_jobs: {
        Row: {
          absolute_expires_at: string | null
          claim_installation_hash: string | null
          claim_token_hash: string | null
          completed_at: string | null
          connection_id: number
          created_at: string
          draft_id: string
          draft_revision: number
          error_code: string | null
          external_account_id: string
          external_id: string | null
          grant_generation: number
          id: number
          immutable_snapshot: NonNullable<Json>
          lease_until: string | null
          provider_result: Json | null
          provider_state: string | null
          quota_position: number
          request_hash: string
          request_id: string
          requested_by: string
          started_at: string | null
          state: string
          updated_at: string
          verified_at: string | null
          version: number
          workspace_id: string
          kleinanzeigen_job_document: Json | null
        }
        ComputedFields: "kleinanzeigen_job_document"
        Insert: {
          absolute_expires_at?: string | null
          claim_installation_hash?: string | null
          claim_token_hash?: string | null
          completed_at?: string | null
          connection_id: number
          created_at?: string
          draft_id: string
          draft_revision: number
          error_code?: string | null
          external_account_id: string
          external_id?: string | null
          grant_generation: number
          id?: never
          immutable_snapshot: NonNullable<Json>
          lease_until?: string | null
          provider_result?: Json | null
          provider_state?: string | null
          quota_position: number
          request_hash: string
          request_id: string
          requested_by: string
          started_at?: string | null
          state?: string
          updated_at?: string
          verified_at?: string | null
          version?: number
          workspace_id: string
        }
        Update: {
          absolute_expires_at?: string | null
          claim_installation_hash?: string | null
          claim_token_hash?: string | null
          completed_at?: string | null
          connection_id?: number
          created_at?: string
          draft_id?: string
          draft_revision?: number
          error_code?: string | null
          external_account_id?: string
          external_id?: string | null
          grant_generation?: number
          id?: never
          immutable_snapshot?: NonNullable<Json>
          lease_until?: string | null
          provider_result?: Json | null
          provider_state?: string | null
          quota_position?: number
          request_hash?: string
          request_id?: string
          requested_by?: string
          started_at?: string | null
          state?: string
          updated_at?: string
          verified_at?: string | null
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kleinanzeigen_publication_jobs_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "kleinanzeigen_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "kleinanzeigen_publication_jobs_workspace_id_draft_id_fkey"
            columns: ["workspace_id", "draft_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "kleinanzeigen_publication_jobs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      kleinanzeigen_publications: {
        Row: {
          available: boolean
          connection_id: number
          currency: string | null
          external_id: string
          id: number
          image_url: string | null
          observed_at: string
          price_cents: number | null
          published_at: string | null
          published_on: string | null
          state: string
          sync_run_id: number | null
          title: string
          url: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          available?: boolean
          connection_id: number
          currency?: string | null
          external_id: string
          id?: never
          image_url?: string | null
          observed_at: string
          price_cents?: number | null
          published_at?: string | null
          published_on?: string | null
          state: string
          sync_run_id?: number | null
          title: string
          url: string
          workspace_id: string
        }
        Update: {
          available?: boolean
          connection_id?: number
          currency?: string | null
          external_id?: string
          id?: never
          image_url?: string | null
          observed_at?: string
          price_cents?: number | null
          published_at?: string | null
          published_on?: string | null
          state?: string
          sync_run_id?: number | null
          title?: string
          url?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kleinanzeigen_publications_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "kleinanzeigen_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "kleinanzeigen_publications_workspace_id_connection_id_sync_fkey"
            columns: ["workspace_id", "connection_id", "sync_run_id"]
            isOneToOne: false
            referencedRelation: "kleinanzeigen_sync_runs"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
        ]
      }
      kleinanzeigen_sync_entries: {
        Row: {
          connection_id: number
          currency: string | null
          external_id: string
          id: number
          image_url: string | null
          price_cents: number | null
          published_at: string | null
          published_on: string | null
          run_id: number
          state: string
          title: string
          url: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: number
          currency?: string | null
          external_id: string
          id?: never
          image_url?: string | null
          price_cents?: number | null
          published_at?: string | null
          published_on?: string | null
          run_id: number
          state: string
          title: string
          url: string
          workspace_id: string
        }
        Update: {
          connection_id?: number
          currency?: string | null
          external_id?: string
          id?: never
          image_url?: string | null
          price_cents?: number | null
          published_at?: string | null
          published_on?: string | null
          run_id?: number
          state?: string
          title?: string
          url?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kleinanzeigen_sync_entries_workspace_id_connection_id_run__fkey"
            columns: ["workspace_id", "connection_id", "run_id"]
            isOneToOne: false
            referencedRelation: "kleinanzeigen_sync_runs"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
        ]
      }
      kleinanzeigen_sync_runs: {
        Row: {
          accepted_pages: NonNullable<Json>
          claim_token_hash: string | null
          completed_at: string | null
          connection_id: number
          error_code: string | null
          grant_generation: number
          id: number
          lease_until: string
          next_cursor: string | null
          requested_at: string
          requested_by: string
          state: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_pages?: NonNullable<Json>
          claim_token_hash?: string | null
          completed_at?: string | null
          connection_id: number
          error_code?: string | null
          grant_generation: number
          id?: never
          lease_until: string
          next_cursor?: string | null
          requested_at?: string
          requested_by: string
          state?: string
          workspace_id: string
        }
        Update: {
          accepted_pages?: NonNullable<Json>
          claim_token_hash?: string | null
          completed_at?: string | null
          connection_id?: number
          error_code?: string | null
          grant_generation?: number
          id?: never
          lease_until?: string
          next_cursor?: string | null
          requested_at?: string
          requested_by?: string
          state?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "kleinanzeigen_sync_runs_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "kleinanzeigen_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      label_brand_lines: {
        Row: {
          archived: boolean
          id: number
          label_brand_id: number
          name: string
          version: number
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          id?: never
          label_brand_id: number
          name: string
          version?: number
        }
        Update: {
          archived?: boolean
          id?: never
          label_brand_id?: number
          name?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "label_brand_lines_label_brand_id_fkey"
            columns: ["label_brand_id"]
            isOneToOne: false
            referencedRelation: "label_brands"
            referencedColumns: ["id"]
          },
        ]
      }
      label_brands: {
        Row: {
          aliases: string[]
          archived: boolean
          created_at: string
          id: number
          name: string
          slug: string
          version: number
        }
        ComputedFields: never
        Insert: {
          aliases?: string[]
          archived?: boolean
          created_at?: string
          id?: never
          name: string
          slug: string
          version?: number
        }
        Update: {
          aliases?: string[]
          archived?: boolean
          created_at?: string
          id?: never
          name?: string
          slug?: string
          version?: number
        }
        Relationships: []
      }
      label_change_events: {
        Row: {
          action: string
          actor_id: string
          details: NonNullable<Json>
          id: number
          label_reference_id: number | null
          label_revision_id: number | null
          occurred_at: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          details?: NonNullable<Json>
          id?: never
          label_reference_id?: number | null
          label_revision_id?: number | null
          occurred_at?: string
        }
        Update: {
          action?: string
          actor_id?: string
          details?: NonNullable<Json>
          id?: never
          label_reference_id?: number | null
          label_revision_id?: number | null
          occurred_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "label_change_events_label_reference_id_fkey"
            columns: ["label_reference_id"]
            isOneToOne: false
            referencedRelation: "label_references"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "label_change_events_label_revision_id_fkey"
            columns: ["label_revision_id"]
            isOneToOne: false
            referencedRelation: "label_revisions"
            referencedColumns: ["id"]
          },
        ]
      }
      label_edit_requests: {
        Row: {
          action: string
          actor_id: string
          created_at: string
          id: number
          input_hash: string
          request_id: string
          result: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          created_at?: string
          id?: never
          input_hash: string
          request_id: string
          result: NonNullable<Json>
        }
        Update: {
          action?: string
          actor_id?: string
          created_at?: string
          id?: never
          input_hash?: string
          request_id?: string
          result?: NonNullable<Json>
        }
        Relationships: []
      }
      label_image_assets: {
        Row: {
          asset_kind: string
          created_at: string
          created_by: string | null
          detail_path: string | null
          gallery_path: string | null
          height: number | null
          id: number
          mime_type: string | null
          original_bytes: number | null
          original_path: string
          processing_status: string
          width: number | null
        }
        ComputedFields: never
        Insert: {
          asset_kind: string
          created_at?: string
          created_by?: string | null
          detail_path?: string | null
          gallery_path?: string | null
          height?: number | null
          id?: never
          mime_type?: string | null
          original_bytes?: number | null
          original_path: string
          processing_status?: string
          width?: number | null
        }
        Update: {
          asset_kind?: string
          created_at?: string
          created_by?: string | null
          detail_path?: string | null
          gallery_path?: string | null
          height?: number | null
          id?: never
          mime_type?: string | null
          original_bytes?: number | null
          original_path?: string
          processing_status?: string
          width?: number | null
        }
        Relationships: []
      }
      label_image_permissions: {
        Row: {
          allowed_use: string
          attribution: string
          evidence_asset_id: number | null
          evidence_kind: string | null
          id: number
          image_kind: string | null
          label_image_asset_id: number
          reviewed_at: string | null
          reviewed_by: string | null
          revoked_at: string | null
          status: string
          version: number
        }
        ComputedFields: never
        Insert: {
          allowed_use?: string
          attribution?: string
          evidence_asset_id?: number | null
          evidence_kind?: never
          id?: never
          image_kind?: never
          label_image_asset_id: number
          reviewed_at?: string | null
          reviewed_by?: string | null
          revoked_at?: string | null
          status?: string
          version?: number
        }
        Update: {
          allowed_use?: string
          attribution?: string
          evidence_asset_id?: number | null
          evidence_kind?: never
          id?: never
          image_kind?: never
          label_image_asset_id?: number
          reviewed_at?: string | null
          reviewed_by?: string | null
          revoked_at?: string | null
          status?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "label_image_permissions_evidence_asset_id_evidence_kind_fkey"
            columns: ["evidence_asset_id", "evidence_kind"]
            isOneToOne: false
            referencedRelation: "label_image_assets"
            referencedColumns: ["id", "asset_kind"]
          },
          {
            foreignKeyName: "label_image_permissions_label_image_asset_id_image_kind_fkey"
            columns: ["label_image_asset_id", "image_kind"]
            isOneToOne: false
            referencedRelation: "label_image_assets"
            referencedColumns: ["id", "asset_kind"]
          },
        ]
      }
      label_library_settings: {
        Row: {
          catalog_version: number
          id: number
          reader_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          catalog_version?: number
          id?: never
          reader_enabled?: boolean
        }
        Update: {
          catalog_version?: number
          id?: never
          reader_enabled?: boolean
        }
        Relationships: []
      }
      label_references: {
        Row: {
          archived: boolean
          created_at: string
          id: number
          label_brand_id: number
          published_revision_id: number | null
          published_state: string | null
          slug: string | null
          version: number
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          created_at?: string
          id?: never
          label_brand_id: number
          published_revision_id?: number | null
          published_state?: never
          slug?: never
          version?: number
        }
        Update: {
          archived?: boolean
          created_at?: string
          id?: never
          label_brand_id?: number
          published_revision_id?: number | null
          published_state?: never
          slug?: never
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "label_references_label_brand_id_fkey"
            columns: ["label_brand_id"]
            isOneToOne: false
            referencedRelation: "label_brands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "label_references_publication_fk"
            columns: ["published_revision_id", "id", "published_state"]
            isOneToOne: false
            referencedRelation: "label_revisions"
            referencedColumns: ["id", "label_reference_id", "state"]
          },
        ]
      }
      label_revision_images: {
        Row: {
          alt: string
          caption: string
          id: number
          image_kind: string | null
          label_image_asset_id: number
          label_revision_id: number
          position: number
          reference_item: string
        }
        ComputedFields: never
        Insert: {
          alt?: string
          caption?: string
          id?: never
          image_kind?: never
          label_image_asset_id: number
          label_revision_id: number
          position: number
          reference_item?: string
        }
        Update: {
          alt?: string
          caption?: string
          id?: never
          image_kind?: never
          label_image_asset_id?: number
          label_revision_id?: number
          position?: number
          reference_item?: string
        }
        Relationships: [
          {
            foreignKeyName: "label_revision_images_label_image_asset_id_image_kind_fkey"
            columns: ["label_image_asset_id", "image_kind"]
            isOneToOne: false
            referencedRelation: "label_image_assets"
            referencedColumns: ["id", "asset_kind"]
          },
          {
            foreignKeyName: "label_revision_images_label_revision_id_fkey"
            columns: ["label_revision_id"]
            isOneToOne: false
            referencedRelation: "label_revisions"
            referencedColumns: ["id"]
          },
        ]
      }
      label_revisions: {
        Row: {
          content: NonNullable<Json>
          created_at: string
          created_by: string | null
          id: number
          label_reference_id: number
          published_at: string | null
          state: string
          version: number
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: never
          label_reference_id: number
          published_at?: string | null
          state?: string
          version?: number
        }
        Update: {
          content?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: never
          label_reference_id?: number
          published_at?: string | null
          state?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "label_revisions_label_reference_id_fkey"
            columns: ["label_reference_id"]
            isOneToOne: false
            referencedRelation: "label_references"
            referencedColumns: ["id"]
          },
        ]
      }
      listing_ai_credit_purchases: {
        Row: {
          account_id: string
          amount_cents: number
          created_at: string
          credits: number
          id: number
          refunded_cents: number
          stripe_payment_intent_id: string
          stripe_session_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount_cents: number
          created_at?: string
          credits: number
          id?: never
          refunded_cents?: number
          stripe_payment_intent_id: string
          stripe_session_id: string
        }
        Update: {
          account_id?: string
          amount_cents?: number
          created_at?: string
          credits?: number
          id?: never
          refunded_cents?: number
          stripe_payment_intent_id?: string
          stripe_session_id?: string
        }
        Relationships: []
      }
      listing_ai_usage: {
        Row: {
          actor_id: string | null
          created_at: string
          credits: number
          estimated_cost_usd: number | null
          id: string
          model: string
          operation: string
          plan_credits: number
          plan_period_start: string | null
          provider_request_id: string | null
          purchased_credits: number
          run_id: string
          usage_tokens: Json | null
          user_id: string
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          credits: number
          estimated_cost_usd?: number | null
          id: string
          model: string
          operation: string
          plan_credits?: number
          plan_period_start?: string | null
          provider_request_id?: string | null
          purchased_credits?: number
          run_id: string
          usage_tokens?: Json | null
          user_id: string
          workspace_id?: string | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          credits?: number
          estimated_cost_usd?: number | null
          id?: string
          model?: string
          operation?: string
          plan_credits?: number
          plan_period_start?: string | null
          provider_request_id?: string | null
          purchased_credits?: number
          run_id?: string
          usage_tokens?: Json | null
          user_id?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "listing_ai_usage_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      listing_images: {
        Row: {
          created_at: string
          file_name: string | null
          id: string
          listing_id: string
          sort_order: number
          storage_path: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_name?: string | null
          id?: string
          listing_id: string
          sort_order: number
          storage_path: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          file_name?: string | null
          id?: string
          listing_id?: string
          sort_order?: number
          storage_path?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "listing_images_listing_fkey"
            columns: ["workspace_id", "listing_id"]
            isOneToOne: false
            referencedRelation: "listings"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      listings: {
        Row: {
          catalog_product_id: string | null
          category_fields: NonNullable<Json>
          category_id: string | null
          created_at: string
          description: string
          end_reason: string | null
          ended_at: string | null
          id: string
          image_selection_saved: boolean
          inventory_item_id: string | null
          item_details: NonNullable<Json>
          last_listed_at: string | null
          listed_count: number
          online_since: string | null
          platform: string
          postal_code: string | null
          price: number
          price_type: string
          revision: number
          schema_revision: string | null
          shipping_price: number | null
          shipping_type: string
          source_reference: Json | null
          status: string
          target_connection_id: number | null
          title: string
          transfer_images_complete: boolean
          transfer_request_id: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          catalog_product_id?: string | null
          category_fields?: NonNullable<Json>
          category_id?: string | null
          created_at?: string
          description: string
          end_reason?: string | null
          ended_at?: string | null
          id?: string
          image_selection_saved?: boolean
          inventory_item_id?: string | null
          item_details?: NonNullable<Json>
          last_listed_at?: string | null
          listed_count?: number
          online_since?: string | null
          platform?: string
          postal_code?: string | null
          price: number
          price_type: string
          revision?: number
          schema_revision?: string | null
          shipping_price?: number | null
          shipping_type: string
          source_reference?: Json | null
          status?: string
          target_connection_id?: number | null
          title: string
          transfer_images_complete?: boolean
          transfer_request_id?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          catalog_product_id?: string | null
          category_fields?: NonNullable<Json>
          category_id?: string | null
          created_at?: string
          description?: string
          end_reason?: string | null
          ended_at?: string | null
          id?: string
          image_selection_saved?: boolean
          inventory_item_id?: string | null
          item_details?: NonNullable<Json>
          last_listed_at?: string | null
          listed_count?: number
          online_since?: string | null
          platform?: string
          postal_code?: string | null
          price?: number
          price_type?: string
          revision?: number
          schema_revision?: string | null
          shipping_price?: number | null
          shipping_type?: string
          source_reference?: Json | null
          status?: string
          target_connection_id?: number | null
          title?: string
          transfer_images_complete?: boolean
          transfer_request_id?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "listings_catalog_product_workspace_fkey"
            columns: ["workspace_id", "catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "listings_item_workspace_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["workspace_id", "inventory_item_id"]
          },
          {
            foreignKeyName: "listings_item_workspace_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "listings_target_connection_fkey"
            columns: ["workspace_id", "target_connection_id"]
            isOneToOne: false
            referencedRelation: "kleinanzeigen_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "listings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      market_research: {
        Row: {
          confidence_score: number | null
          created_at: string
          deal_score: number | null
          fair_value: number | null
          fast_sale_price: number | null
          id: string
          inventory_item_id: string | null
          max_buy_price: number | null
          query: string
          recommended_listing_price: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          confidence_score?: number | null
          created_at?: string
          deal_score?: number | null
          fair_value?: number | null
          fast_sale_price?: number | null
          id?: string
          inventory_item_id?: string | null
          max_buy_price?: number | null
          query: string
          recommended_listing_price?: number | null
          workspace_id: string
        }
        Update: {
          confidence_score?: number | null
          created_at?: string
          deal_score?: number | null
          fair_value?: number | null
          fast_sale_price?: number | null
          id?: string
          inventory_item_id?: string | null
          max_buy_price?: number | null
          query?: string
          recommended_listing_price?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "market_research_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["workspace_id", "inventory_item_id"]
          },
          {
            foreignKeyName: "market_research_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "market_research_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_account_actions: {
        Row: {
          absolute_expires_at: string | null
          ai_connection_id: string | null
          attempts: number
          browser_session_id: string | null
          claim_token: string | null
          connection_id: string
          created_at: string
          entry_id: string | null
          entry_kind: string | null
          error_code: string | null
          external_account_id: string | null
          external_id: string | null
          finished_at: string | null
          history_purged_at: string | null
          id: number
          is_write: boolean
          kind: string
          lease_expires_at: string | null
          not_before: string | null
          payload: Json | null
          prepared_photo_urls: string[] | null
          provider_profile_id: string | null
          public_id: string
          queue_order: number
          reconciliation_action_id: string | null
          request_hash: string
          request_id: string
          requested_by: string
          resource_key: string | null
          result: Json | null
          runner_id: string | null
          started_at: string | null
          state: string
          title: string | null
          updated_at: string
          version: number
          worker_epoch: number | null
          worker_id: string | null
          workspace_id: string
          write_started_at: string | null
          ai_connection_price_valid: boolean | null
          marketplace_account_action_authorized: boolean | null
          marketplace_account_action_auto_reconcile: undefined | null
          marketplace_account_action_public: Json | null
          marketplace_account_action_target: Json | null
        }
        ComputedFields:
          | "ai_connection_price_valid"
          | "marketplace_account_action_authorized"
          | "marketplace_account_action_auto_reconcile"
          | "marketplace_account_action_public"
          | "marketplace_account_action_target"
        Insert: {
          absolute_expires_at?: string | null
          ai_connection_id?: string | null
          attempts?: number
          browser_session_id?: string | null
          claim_token?: string | null
          connection_id: string
          created_at?: string
          entry_id?: string | null
          entry_kind?: string | null
          error_code?: string | null
          external_account_id?: string | null
          external_id?: string | null
          finished_at?: string | null
          history_purged_at?: string | null
          id?: never
          is_write: boolean
          kind: string
          lease_expires_at?: string | null
          not_before?: string | null
          payload?: Json | null
          prepared_photo_urls?: string[] | null
          provider_profile_id?: string | null
          public_id?: string
          queue_order?: number
          reconciliation_action_id?: string | null
          request_hash: string
          request_id: string
          requested_by: string
          resource_key?: string | null
          result?: Json | null
          runner_id?: string | null
          started_at?: string | null
          state?: string
          title?: string | null
          updated_at?: string
          version?: number
          worker_epoch?: number | null
          worker_id?: string | null
          workspace_id: string
          write_started_at?: string | null
        }
        Update: {
          absolute_expires_at?: string | null
          ai_connection_id?: string | null
          attempts?: number
          browser_session_id?: string | null
          claim_token?: string | null
          connection_id?: string
          created_at?: string
          entry_id?: string | null
          entry_kind?: string | null
          error_code?: string | null
          external_account_id?: string | null
          external_id?: string | null
          finished_at?: string | null
          history_purged_at?: string | null
          id?: never
          is_write?: boolean
          kind?: string
          lease_expires_at?: string | null
          not_before?: string | null
          payload?: Json | null
          prepared_photo_urls?: string[] | null
          provider_profile_id?: string | null
          public_id?: string
          queue_order?: number
          reconciliation_action_id?: string | null
          request_hash?: string
          request_id?: string
          requested_by?: string
          resource_key?: string | null
          result?: Json | null
          runner_id?: string | null
          started_at?: string | null
          state?: string
          title?: string | null
          updated_at?: string
          version?: number
          worker_epoch?: number | null
          worker_id?: string | null
          workspace_id?: string
          write_started_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_account_actions_ai_connection_id_fkey"
            columns: ["ai_connection_id"]
            isOneToOne: false
            referencedRelation: "ai_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_account_actions_browser_session_id_fkey"
            columns: ["browser_session_id"]
            isOneToOne: false
            referencedRelation: "marketplace_browser_sessions"
            referencedColumns: ["public_id"]
          },
          {
            foreignKeyName: "marketplace_account_actions_reconciliation_action_id_fkey"
            columns: ["reconciliation_action_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_actions"
            referencedColumns: ["public_id"]
          },
          {
            foreignKeyName: "marketplace_account_actions_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_account_entries: {
        Row: {
          body: NonNullable<Json>
          connection_id: string
          conversation_read_version: string | null
          external_id: string
          favorite_notification_version: number | null
          id: string
          kind: string
          observed_at: string
          parent_id: string | null
          sort_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          body: NonNullable<Json>
          connection_id: string
          conversation_read_version?: string | null
          external_id: string
          favorite_notification_version?: number | null
          id?: string
          kind: string
          observed_at?: string
          parent_id?: string | null
          sort_at?: string
          workspace_id: string
        }
        Update: {
          body?: NonNullable<Json>
          connection_id?: string
          conversation_read_version?: string | null
          external_id?: string
          favorite_notification_version?: number | null
          id?: string
          kind?: string
          observed_at?: string
          parent_id?: string | null
          sort_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_account_entries_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_account_entries_workspace_id_connection_id_par_fkey"
            columns: ["workspace_id", "connection_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_account_entries_workspace_id_connection_id_par_fkey"
            columns: ["workspace_id", "connection_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
        ]
      }
      marketplace_account_sync_sources: {
        Row: {
          area: string
          connection_id: string
          failure: string | null
          id: number
          last_complete_at: string | null
          last_success_at: string | null
          observed_at: string
          status: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          area: string
          connection_id: string
          failure?: string | null
          id?: never
          last_complete_at?: string | null
          last_success_at?: string | null
          observed_at: string
          status: string
          workspace_id: string
        }
        Update: {
          area?: string
          connection_id?: string
          failure?: string | null
          id?: never
          last_complete_at?: string | null
          last_success_at?: string | null
          observed_at?: string
          status?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_account_sync_source_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_browser_pool_settings: {
        Row: {
          id: number
          max_browsers: number
          max_direct_reads: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          id?: never
          max_browsers?: number
          max_direct_reads?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: never
          max_browsers?: number
          max_direct_reads?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      marketplace_browser_profiles: {
        Row: {
          connection_id: string
          created_at: string
          id: number
          provider_profile_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          created_at?: string
          id?: never
          provider_profile_id: string
          workspace_id: string
        }
        Update: {
          connection_id?: string
          created_at?: string
          id?: never
          provider_profile_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_browser_profiles_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_browser_sessions: {
        Row: {
          absolute_expires_at: string | null
          account_action_id: string | null
          chrome_requested_at: string | null
          cloud_setup_id: string | null
          connection_id: string
          created_at: string
          expires_at: string
          heartbeat_at: string | null
          id: number
          operation_id: string | null
          provider_profile_id: string
          provider_stopped_at: string | null
          public_id: string
          started_by: string
          state: string
          stop_reason: string | null
          uses_chrome: boolean
          worker_epoch: number | null
          worker_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          absolute_expires_at?: string | null
          account_action_id?: string | null
          chrome_requested_at?: string | null
          cloud_setup_id?: string | null
          connection_id: string
          created_at?: string
          expires_at: string
          heartbeat_at?: string | null
          id?: never
          operation_id?: string | null
          provider_profile_id: string
          provider_stopped_at?: string | null
          public_id?: string
          started_by: string
          state?: string
          stop_reason?: string | null
          uses_chrome?: boolean
          worker_epoch?: number | null
          worker_id?: string | null
          workspace_id: string
        }
        Update: {
          absolute_expires_at?: string | null
          account_action_id?: string | null
          chrome_requested_at?: string | null
          cloud_setup_id?: string | null
          connection_id?: string
          created_at?: string
          expires_at?: string
          heartbeat_at?: string | null
          id?: never
          operation_id?: string | null
          provider_profile_id?: string
          provider_stopped_at?: string | null
          public_id?: string
          started_by?: string
          state?: string
          stop_reason?: string | null
          uses_chrome?: boolean
          worker_epoch?: number | null
          worker_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_browser_sessions_account_action_id_fkey"
            columns: ["account_action_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_actions"
            referencedColumns: ["public_id"]
          },
          {
            foreignKeyName: "marketplace_browser_sessions_cloud_setup_id_fkey"
            columns: ["cloud_setup_id"]
            isOneToOne: false
            referencedRelation: "marketplace_cloud_setups"
            referencedColumns: ["public_id"]
          },
          {
            foreignKeyName: "marketplace_browser_sessions_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_cloud_ip_allowances: {
        Row: {
          id: number
          ip_limit: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          ip_limit: number
          workspace_id: string
        }
        Update: {
          id?: never
          ip_limit?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_cloud_ip_allowances_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_cloud_ip_purchases: {
        Row: {
          attempt_id: string
          connection_id: string | null
          created_at: string
          currency: string
          display_name: string | null
          duration_days: number
          id: number
          price_cents: number
          provider_order_id: string | null
          quantity: number
          request_id: string
          requested_by: string
          state: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          connection_id?: string | null
          created_at?: string
          currency?: string
          display_name?: string | null
          duration_days?: number
          id?: never
          price_cents: number
          provider_order_id?: string | null
          quantity?: number
          request_id: string
          requested_by: string
          state?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          attempt_id?: string
          connection_id?: string | null
          created_at?: string
          currency?: string
          display_name?: string | null
          duration_days?: number
          id?: never
          price_cents?: number
          provider_order_id?: string | null
          quantity?: number
          request_id?: string
          requested_by?: string
          state?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_cloud_ip_purchases_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_cloud_ips: {
        Row: {
          admin_retired_at: string | null
          country_code: string
          created_at: string
          enabled: boolean
          exit_ip_fingerprint: string
          expires_at: string
          id: number
          is_dedicated_isp: boolean
          network_id: string
          order_reference: string
          provider: string
          retired_after_ban_at: string | null
          slot_owner_id: string | null
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          admin_retired_at?: string | null
          country_code: string
          created_at?: string
          enabled?: boolean
          exit_ip_fingerprint: string
          expires_at: string
          id?: never
          is_dedicated_isp?: boolean
          network_id: string
          order_reference: string
          provider?: string
          retired_after_ban_at?: string | null
          slot_owner_id?: string | null
          verified_at?: string | null
        }
        Update: {
          admin_retired_at?: string | null
          country_code?: string
          created_at?: string
          enabled?: boolean
          exit_ip_fingerprint?: string
          expires_at?: string
          id?: never
          is_dedicated_isp?: boolean
          network_id?: string
          order_reference?: string
          provider?: string
          retired_after_ban_at?: string | null
          slot_owner_id?: string | null
          verified_at?: string | null
        }
        Relationships: []
      }
      marketplace_cloud_message_permissions: {
        Row: {
          approved_by: string
          authorization_version: number
          browser_profile_id: number
          connection_id: string
          created_at: string
          external_account_id: string
          id: number
          legacy_negotiation_approval: boolean
          provider_profile_id: string
          revoked_at: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          approved_by: string
          authorization_version?: number
          browser_profile_id: number
          connection_id: string
          created_at?: string
          external_account_id: string
          id?: never
          legacy_negotiation_approval?: boolean
          provider_profile_id: string
          revoked_at?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          approved_by?: string
          authorization_version?: number
          browser_profile_id?: number
          connection_id?: string
          created_at?: string
          external_account_id?: string
          id?: never
          legacy_negotiation_approval?: boolean
          provider_profile_id?: string
          revoked_at?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_cloud_message_permi_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_cloud_message_permissions_browser_profile_id_fkey"
            columns: ["browser_profile_id"]
            isOneToOne: false
            referencedRelation: "marketplace_browser_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_cloud_pool_members: {
        Row: {
          capacity: number
          id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          capacity: number
          id?: never
          user_id: string
        }
        Update: {
          capacity?: number
          id?: never
          user_id?: string
        }
        Relationships: []
      }
      marketplace_cloud_setups: {
        Row: {
          addon_change_id: string | null
          admin_pinned: boolean
          browser_dialog_id: string | null
          browser_presence_expires_at: string | null
          cloud_ip_id: number
          cloud_ip_slot: number | null
          cloud_subscription_id: number | null
          connection_id: string
          created_at: string
          expected_external_account_id: string | null
          expected_grant_generation: number | null
          expected_grant_revoked_at: string | null
          expires_at: string
          id: number
          is_new_connection: boolean
          move_target_id: number | null
          previous_provider_profile_id: string | null
          provider_profile_id: string | null
          public_id: string
          request_id: string
          requested_by: string
          requested_name: string | null
          state: string
          subscription_slot_type: string | null
          updated_at: string
          verified_external_account_id: string | null
          verified_username: string | null
          worker_epoch: number | null
          worker_id: string | null
          workspace_id: string
          marketplace_cloud_setup_public: Json | null
          marketplace_proxy_movable: boolean | null
        }
        ComputedFields:
          "marketplace_cloud_setup_public" | "marketplace_proxy_movable"
        Insert: {
          addon_change_id?: string | null
          admin_pinned?: boolean
          browser_dialog_id?: string | null
          browser_presence_expires_at?: string | null
          cloud_ip_id: number
          cloud_ip_slot?: number | null
          cloud_subscription_id?: number | null
          connection_id: string
          created_at?: string
          expected_external_account_id?: string | null
          expected_grant_generation?: number | null
          expected_grant_revoked_at?: string | null
          expires_at?: string
          id?: never
          is_new_connection: boolean
          move_target_id?: number | null
          previous_provider_profile_id?: string | null
          provider_profile_id?: string | null
          public_id?: string
          request_id: string
          requested_by: string
          requested_name?: string | null
          state?: string
          subscription_slot_type?: string | null
          updated_at?: string
          verified_external_account_id?: string | null
          verified_username?: string | null
          worker_epoch?: number | null
          worker_id?: string | null
          workspace_id: string
        }
        Update: {
          addon_change_id?: string | null
          admin_pinned?: boolean
          browser_dialog_id?: string | null
          browser_presence_expires_at?: string | null
          cloud_ip_id?: number
          cloud_ip_slot?: number | null
          cloud_subscription_id?: number | null
          connection_id?: string
          created_at?: string
          expected_external_account_id?: string | null
          expected_grant_generation?: number | null
          expected_grant_revoked_at?: string | null
          expires_at?: string
          id?: never
          is_new_connection?: boolean
          move_target_id?: number | null
          previous_provider_profile_id?: string | null
          provider_profile_id?: string | null
          public_id?: string
          request_id?: string
          requested_by?: string
          requested_name?: string | null
          state?: string
          subscription_slot_type?: string | null
          updated_at?: string
          verified_external_account_id?: string | null
          verified_username?: string | null
          worker_epoch?: number | null
          worker_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_cloud_setups_addon_change_id_fkey"
            columns: ["addon_change_id"]
            isOneToOne: false
            referencedRelation: "account_subscription_changes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_cloud_setups_cloud_ip_id_fkey"
            columns: ["cloud_ip_id"]
            isOneToOne: false
            referencedRelation: "marketplace_cloud_ips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_cloud_setups_cloud_subscription_id_fkey"
            columns: ["cloud_subscription_id"]
            isOneToOne: false
            referencedRelation: "cloud_beta_subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_cloud_setups_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_connections: {
        Row: {
          account_ban_until: string | null
          account_banned: boolean
          account_banned_at: string | null
          browser_dialog_id: string | null
          browser_dialog_user_id: string | null
          browser_presence_expires_at: string | null
          capabilities: NonNullable<Json>
          created_at: string
          display_name: string
          execution_mode: string
          external_account_id: string | null
          id: string
          last_synced_at: string | null
          marketplace: string
          resume_status: string | null
          sort_order: number
          status: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          account_ban_until?: string | null
          account_banned?: boolean
          account_banned_at?: string | null
          browser_dialog_id?: string | null
          browser_dialog_user_id?: string | null
          browser_presence_expires_at?: string | null
          capabilities?: NonNullable<Json>
          created_at?: string
          display_name: string
          execution_mode?: string
          external_account_id?: string | null
          id?: string
          last_synced_at?: string | null
          marketplace?: string
          resume_status?: string | null
          sort_order?: number
          status?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          account_ban_until?: string | null
          account_banned?: boolean
          account_banned_at?: string | null
          browser_dialog_id?: string | null
          browser_dialog_user_id?: string | null
          browser_presence_expires_at?: string | null
          capabilities?: NonNullable<Json>
          created_at?: string
          display_name?: string
          execution_mode?: string
          external_account_id?: string | null
          id?: string
          last_synced_at?: string | null
          marketplace?: string
          resume_status?: string | null
          sort_order?: number
          status?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_connections_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_favorite_message_events: {
        Row: {
          actor_id: string
          claim_token: string | null
          cloud_authorization_version: number | null
          cloud_browser_session_id: string | null
          cloud_phase: string | null
          cloud_retry_at: string | null
          cloud_runner_id: string | null
          cloud_worker_epoch: number | null
          cloud_worker_id: string | null
          connection_id: string
          error_code: string | null
          event_at: string
          execution_mode: string
          external_account_id: string | null
          external_conversation_id: string | null
          external_id: string
          external_message_id: string | null
          external_offer_id: string | null
          external_transaction_id: string | null
          grant_generation: number | null
          id: string
          item_id: string
          lease_expires_at: string | null
          message_offer_base_price_cents: number | null
          message_text: string | null
          offer_config: Json | null
          offer_error_code: string | null
          offer_price_cents: number | null
          offer_state: string
          origin: string
          queue_order: number
          request_id: string | null
          requested_by: string | null
          setting_version: number
          state: string
          title: string
          updated_at: string
          workspace_id: string
          marketplace_cloud_favorite_event_authorized: boolean | null
          marketplace_cloud_favorite_event_user: string | null
        }
        ComputedFields:
          | "marketplace_cloud_favorite_event_authorized"
          | "marketplace_cloud_favorite_event_user"
        Insert: {
          actor_id: string
          claim_token?: string | null
          cloud_authorization_version?: number | null
          cloud_browser_session_id?: string | null
          cloud_phase?: string | null
          cloud_retry_at?: string | null
          cloud_runner_id?: string | null
          cloud_worker_epoch?: number | null
          cloud_worker_id?: string | null
          connection_id: string
          error_code?: string | null
          event_at: string
          execution_mode?: string
          external_account_id?: string | null
          external_conversation_id?: string | null
          external_id: string
          external_message_id?: string | null
          external_offer_id?: string | null
          external_transaction_id?: string | null
          grant_generation?: number | null
          id?: string
          item_id: string
          lease_expires_at?: string | null
          message_offer_base_price_cents?: number | null
          message_text?: string | null
          offer_config?: Json | null
          offer_error_code?: string | null
          offer_price_cents?: number | null
          offer_state?: string
          origin?: string
          queue_order?: number
          request_id?: string | null
          requested_by?: string | null
          setting_version: number
          state?: string
          title: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          actor_id?: string
          claim_token?: string | null
          cloud_authorization_version?: number | null
          cloud_browser_session_id?: string | null
          cloud_phase?: string | null
          cloud_retry_at?: string | null
          cloud_runner_id?: string | null
          cloud_worker_epoch?: number | null
          cloud_worker_id?: string | null
          connection_id?: string
          error_code?: string | null
          event_at?: string
          execution_mode?: string
          external_account_id?: string | null
          external_conversation_id?: string | null
          external_id?: string
          external_message_id?: string | null
          external_offer_id?: string | null
          external_transaction_id?: string | null
          grant_generation?: number | null
          id?: string
          item_id?: string
          lease_expires_at?: string | null
          message_offer_base_price_cents?: number | null
          message_text?: string | null
          offer_config?: Json | null
          offer_error_code?: string | null
          offer_price_cents?: number | null
          offer_state?: string
          origin?: string
          queue_order?: number
          request_id?: string | null
          requested_by?: string | null
          setting_version?: number
          state?: string
          title?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_favorite_message_ev_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_favorite_message_settings: {
        Row: {
          activated_at: string | null
          approved_by: string | null
          cloud_authorization_version: number | null
          config: NonNullable<Json>
          connection_id: string
          enabled: boolean
          execution_mode: string
          external_account_id: string | null
          grant_generation: number | null
          id: number
          last_checked_at: string | null
          version: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          approved_by?: string | null
          cloud_authorization_version?: number | null
          config: NonNullable<Json>
          connection_id: string
          enabled?: boolean
          execution_mode?: string
          external_account_id?: string | null
          grant_generation?: number | null
          id?: never
          last_checked_at?: string | null
          version?: number
          workspace_id: string
        }
        Update: {
          activated_at?: string | null
          approved_by?: string | null
          cloud_authorization_version?: number | null
          config?: NonNullable<Json>
          connection_id?: string
          enabled?: boolean
          execution_mode?: string
          external_account_id?: string | null
          grant_generation?: number | null
          id?: never
          last_checked_at?: string | null
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_favorite_message_se_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_favorite_notification_events: {
        Row: {
          connection_id: string
          entry_id: string
          external_listing_id: string
          favorites: number
          id: number
          native_shadowed: boolean
          notification_id: number
          observed_at: string
          previous_favorites: number
          previous_observed_at: string | null
          setting_version: number
          title: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          entry_id: string
          external_listing_id: string
          favorites: number
          id?: never
          native_shadowed?: boolean
          notification_id: number
          observed_at: string
          previous_favorites: number
          previous_observed_at?: string | null
          setting_version: number
          title: string
          workspace_id: string
        }
        Update: {
          connection_id?: string
          entry_id?: string
          external_listing_id?: string
          favorites?: number
          id?: never
          native_shadowed?: boolean
          notification_id?: number
          observed_at?: string
          previous_favorites?: number
          previous_observed_at?: string | null
          setting_version?: number
          title?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_favorite_notifica_workspace_id_connection_id_n_fkey"
            columns: ["workspace_id", "connection_id", "notification_id"]
            isOneToOne: false
            referencedRelation: "marketplace_favorite_notifications"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
        ]
      }
      marketplace_favorite_notification_settings: {
        Row: {
          baseline_pending: boolean
          connection_id: string
          enabled: boolean
          id: number
          native_baseline_at: string | null
          native_baseline_owner_id: string | null
          native_baseline_version: number | null
          native_last_checked_at: string | null
          version: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          baseline_pending?: boolean
          connection_id: string
          enabled?: boolean
          id?: never
          native_baseline_at?: string | null
          native_baseline_owner_id?: string | null
          native_baseline_version?: number | null
          native_last_checked_at?: string | null
          version?: number
          workspace_id: string
        }
        Update: {
          baseline_pending?: boolean
          connection_id?: string
          enabled?: boolean
          id?: never
          native_baseline_at?: string | null
          native_baseline_owner_id?: string | null
          native_baseline_version?: number | null
          native_last_checked_at?: string | null
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_favorite_notificati_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_favorite_notifications: {
        Row: {
          connection_id: string
          id: number
          native_shadowed: boolean
          observed_at: string
          read: boolean
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          id?: never
          native_shadowed?: boolean
          observed_at: string
          read?: boolean
          workspace_id: string
        }
        Update: {
          connection_id?: string
          id?: never
          native_shadowed?: boolean
          observed_at?: string
          read?: boolean
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_favorite_notificat_workspace_id_connection_id_fkey1"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_feedback_notifications: {
        Row: {
          author_name: string | null
          cleared_at: string | null
          connection_id: string
          external_feedback_id: string
          id: number
          is_automatic: boolean | null
          notified_at: string | null
          observed_at: string
          rating: number | null
          read: boolean
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          author_name?: string | null
          cleared_at?: string | null
          connection_id: string
          external_feedback_id: string
          id?: never
          is_automatic?: boolean | null
          notified_at?: string | null
          observed_at: string
          rating?: number | null
          read?: boolean
          workspace_id: string
        }
        Update: {
          author_name?: string | null
          cleared_at?: string | null
          connection_id?: string
          external_feedback_id?: string
          id?: never
          is_automatic?: boolean | null
          notified_at?: string | null
          observed_at?: string
          rating?: number | null
          read?: boolean
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_feedback_notificati_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_listing_drafts: {
        Row: {
          connection_id: string | null
          content: NonNullable<Json>
          created_at: string
          created_by: string
          deleted_at: string | null
          id: number
          image_ids: number[]
          inventory_item_id: string | null
          photo_options: NonNullable<Json>
          relist_deleted_account_id: string | null
          relist_deleted_at: string | null
          relist_external_id: string | null
          request_id: string
          revision: number
          updated_at: string
          workspace_id: string
          marketplace_listing_draft_document: Json | null
        }
        ComputedFields: "marketplace_listing_draft_document"
        Insert: {
          connection_id?: string | null
          content?: NonNullable<Json>
          created_at?: string
          created_by: string
          deleted_at?: string | null
          id?: never
          image_ids?: number[]
          inventory_item_id?: string | null
          photo_options?: NonNullable<Json>
          relist_deleted_account_id?: string | null
          relist_deleted_at?: string | null
          relist_external_id?: string | null
          request_id?: string
          revision?: number
          updated_at?: string
          workspace_id: string
        }
        Update: {
          connection_id?: string | null
          content?: NonNullable<Json>
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          id?: never
          image_ids?: number[]
          inventory_item_id?: string | null
          photo_options?: NonNullable<Json>
          relist_deleted_account_id?: string | null
          relist_deleted_at?: string | null
          relist_external_id?: string | null
          request_id?: string
          revision?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listing_drafts_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_listing_drafts_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listing_drafts_workspace_id_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["workspace_id", "inventory_item_id"]
          },
          {
            foreignKeyName: "marketplace_listing_drafts_workspace_id_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_listing_favorite_discounts: {
        Row: {
          connection_id: string
          discount_percent: number
          external_account_id: string
          id: number
          item_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          discount_percent: number
          external_account_id: string
          id?: never
          item_id: string
          workspace_id: string
        }
        Update: {
          connection_id?: string
          discount_percent?: number
          external_account_id?: string
          id?: never
          item_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listing_favorite_di_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_listing_images: {
        Row: {
          byte_size: number
          created_at: string
          created_by: string
          draft_id: number
          edit_crop: Json | null
          edit_entry_id: string | null
          edit_look: Json | null
          edit_original_id: number | null
          file_name: string
          id: number
          mime_type: string
          state: string
          storage_path: string
          superseded_at: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          byte_size: number
          created_at?: string
          created_by: string
          draft_id: number
          edit_crop?: Json | null
          edit_entry_id?: string | null
          edit_look?: Json | null
          edit_original_id?: number | null
          file_name: string
          id?: never
          mime_type: string
          state?: string
          storage_path: string
          superseded_at?: string | null
          workspace_id: string
        }
        Update: {
          byte_size?: number
          created_at?: string
          created_by?: string
          draft_id?: number
          edit_crop?: Json | null
          edit_entry_id?: string | null
          edit_look?: Json | null
          edit_original_id?: number | null
          file_name?: string
          id?: never
          mime_type?: string
          state?: string
          storage_path?: string
          superseded_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listing_images_edit_original_id_fkey"
            columns: ["edit_original_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listing_images"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listing_images_workspace_id_draft_id_fkey"
            columns: ["workspace_id", "draft_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listing_drafts"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_listing_jobs: {
        Row: {
          absolute_expires_at: string | null
          action: string
          ai_connection_id: string | null
          attempt_count: number
          authorization_version: number
          claim_token: string | null
          cloud_browser_session_id: string | null
          cloud_worker_epoch: number | null
          cloud_worker_id: string | null
          connection_id: string | null
          created_at: string
          draft_id: number
          draft_revision: number
          editing_previous_error_code: string | null
          editing_previous_state: string | null
          error_code: string | null
          execution_mode: string
          external_account_id: string
          external_id: string | null
          finished_at: string | null
          id: number
          late_policy: string
          lease_expires_at: string | null
          permission_id: number | null
          provider_result: Json | null
          provider_state: string | null
          queue_order: number
          relist_delay_seconds: number
          relist_entry_id: string | null
          relist_imported_at: string | null
          relist_publish_at: string | null
          replaces_job_id: number | null
          request_hash: string
          request_id: string
          requested_by: string
          scheduled_at: string | null
          snapshot: NonNullable<Json>
          stage: string | null
          started_at: string | null
          state: string
          time_zone: string | null
          updated_at: string
          verified_at: string | null
          version: number
          workspace_id: string
          ai_connection_listing_job_valid: boolean | null
          marketplace_bind_relisting_entry: string | null
          marketplace_create_confirmed_listing_entry: string | null
          marketplace_listing_job_blocker: string | null
          marketplace_listing_job_document: Json | null
          marketplace_listing_job_draft_document: Json | null
          marketplace_listing_job_valid: boolean | null
          marketplace_relink_relisting_entry: string | null
          marketplace_relisting_job_is_latest: boolean | null
          marketplace_request_relisting_import: undefined | null
        }
        ComputedFields:
          | "ai_connection_listing_job_valid"
          | "marketplace_bind_relisting_entry"
          | "marketplace_create_confirmed_listing_entry"
          | "marketplace_listing_job_blocker"
          | "marketplace_listing_job_document"
          | "marketplace_listing_job_draft_document"
          | "marketplace_listing_job_valid"
          | "marketplace_relink_relisting_entry"
          | "marketplace_relisting_job_is_latest"
          | "marketplace_request_relisting_import"
        Insert: {
          absolute_expires_at?: string | null
          action: string
          ai_connection_id?: string | null
          attempt_count?: number
          authorization_version: number
          claim_token?: string | null
          cloud_browser_session_id?: string | null
          cloud_worker_epoch?: number | null
          cloud_worker_id?: string | null
          connection_id?: string | null
          created_at?: string
          draft_id: number
          draft_revision: number
          editing_previous_error_code?: string | null
          editing_previous_state?: string | null
          error_code?: string | null
          execution_mode: string
          external_account_id: string
          external_id?: string | null
          finished_at?: string | null
          id?: never
          late_policy?: string
          lease_expires_at?: string | null
          permission_id?: number | null
          provider_result?: Json | null
          provider_state?: string | null
          queue_order?: number
          relist_delay_seconds?: number
          relist_entry_id?: string | null
          relist_imported_at?: string | null
          relist_publish_at?: string | null
          replaces_job_id?: number | null
          request_hash: string
          request_id: string
          requested_by: string
          scheduled_at?: string | null
          snapshot: NonNullable<Json>
          stage?: string | null
          started_at?: string | null
          state?: string
          time_zone?: string | null
          updated_at?: string
          verified_at?: string | null
          version?: number
          workspace_id: string
        }
        Update: {
          absolute_expires_at?: string | null
          action?: string
          ai_connection_id?: string | null
          attempt_count?: number
          authorization_version?: number
          claim_token?: string | null
          cloud_browser_session_id?: string | null
          cloud_worker_epoch?: number | null
          cloud_worker_id?: string | null
          connection_id?: string | null
          created_at?: string
          draft_id?: number
          draft_revision?: number
          editing_previous_error_code?: string | null
          editing_previous_state?: string | null
          error_code?: string | null
          execution_mode?: string
          external_account_id?: string
          external_id?: string | null
          finished_at?: string | null
          id?: never
          late_policy?: string
          lease_expires_at?: string | null
          permission_id?: number | null
          provider_result?: Json | null
          provider_state?: string | null
          queue_order?: number
          relist_delay_seconds?: number
          relist_entry_id?: string | null
          relist_imported_at?: string | null
          relist_publish_at?: string | null
          replaces_job_id?: number | null
          request_hash?: string
          request_id?: string
          requested_by?: string
          scheduled_at?: string | null
          snapshot?: NonNullable<Json>
          stage?: string | null
          started_at?: string | null
          state?: string
          time_zone?: string | null
          updated_at?: string
          verified_at?: string | null
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listing_jobs_ai_connection_id_fkey"
            columns: ["ai_connection_id"]
            isOneToOne: false
            referencedRelation: "ai_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listing_jobs_cloud_browser_session_id_fkey"
            columns: ["cloud_browser_session_id"]
            isOneToOne: false
            referencedRelation: "marketplace_browser_sessions"
            referencedColumns: ["public_id"]
          },
          {
            foreignKeyName: "marketplace_listing_jobs_permission_id_fkey"
            columns: ["permission_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listing_permissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listing_jobs_replaces_job_id_fkey"
            columns: ["replaces_job_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listing_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listing_jobs_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_listing_jobs_workspace_id_connection_id_relist_fkey"
            columns: ["workspace_id", "connection_id", "relist_entry_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_listing_jobs_workspace_id_connection_id_relist_fkey"
            columns: ["workspace_id", "connection_id", "relist_entry_id"]
            isOneToOne: false
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_listing_jobs_workspace_id_draft_id_fkey"
            columns: ["workspace_id", "draft_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listing_drafts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_listing_jobs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_listing_metric_observations: {
        Row: {
          connection_id: string
          entry_id: string | null
          favorites: number | null
          id: number
          observed_at: string
          statistic_item_id: number
          views: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          entry_id?: string | null
          favorites?: number | null
          id?: never
          observed_at: string
          statistic_item_id: number
          views?: number | null
          workspace_id: string
        }
        Update: {
          connection_id?: string
          entry_id?: string | null
          favorites?: number | null
          id?: never
          observed_at?: string
          statistic_item_id?: number
          views?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listing_metric_obse_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_listing_metric_observations_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listing_metric_observations_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listing_metric_observations_statistic_item_id_fkey"
            columns: ["statistic_item_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listing_statistic_items"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_listing_permissions: {
        Row: {
          approved_by: string
          authorization_version: number
          browser_profile_id: number | null
          connection_id: string
          created_at: string
          execution_mode: string
          external_account_id: string
          id: number
          provider_profile_id: string | null
          revoked_at: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          approved_by: string
          authorization_version?: number
          browser_profile_id?: number | null
          connection_id: string
          created_at?: string
          execution_mode: string
          external_account_id: string
          id?: never
          provider_profile_id?: string | null
          revoked_at?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          approved_by?: string
          authorization_version?: number
          browser_profile_id?: number | null
          connection_id?: string
          created_at?: string
          execution_mode?: string
          external_account_id?: string
          id?: never
          provider_profile_id?: string | null
          revoked_at?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listing_permissions_browser_profile_id_fkey"
            columns: ["browser_profile_id"]
            isOneToOne: false
            referencedRelation: "marketplace_browser_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_listing_permissions_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_listing_photo_sources: {
        Row: {
          connection_id: string
          created_at: string
          current_images: Json | null
          current_provider_urls: string[] | null
          draft_id: number
          external_account_id: string
          external_id: string
          id: number
          images: NonNullable<Json>
          saved_draft_revision: number | null
          saved_photo_options: Json | null
          workspace_id: string
          marketplace_listing_source_options: Json | null
        }
        ComputedFields: "marketplace_listing_source_options"
        Insert: {
          connection_id: string
          created_at?: string
          current_images?: Json | null
          current_provider_urls?: string[] | null
          draft_id: number
          external_account_id: string
          external_id: string
          id?: never
          images: NonNullable<Json>
          saved_draft_revision?: number | null
          saved_photo_options?: Json | null
          workspace_id: string
        }
        Update: {
          connection_id?: string
          created_at?: string
          current_images?: Json | null
          current_provider_urls?: string[] | null
          draft_id?: number
          external_account_id?: string
          external_id?: string
          id?: never
          images?: NonNullable<Json>
          saved_draft_revision?: number | null
          saved_photo_options?: Json | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listing_photo_sourc_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_listing_photo_sources_workspace_id_draft_id_fkey"
            columns: ["workspace_id", "draft_id"]
            isOneToOne: false
            referencedRelation: "marketplace_listing_drafts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_listing_photo_sources_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_listing_statistic_items: {
        Row: {
          connection_id: string
          currency: string | null
          external_id: string
          first_seen_at: string
          id: number
          image_url: string | null
          last_seen_at: string
          price: number | null
          removed_at: string | null
          title: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          currency?: string | null
          external_id: string
          first_seen_at: string
          id?: never
          image_url?: string | null
          last_seen_at: string
          price?: number | null
          removed_at?: string | null
          title: string
          workspace_id: string
        }
        Update: {
          connection_id?: string
          currency?: string | null
          external_id?: string
          first_seen_at?: string
          id?: never
          image_url?: string | null
          last_seen_at?: string
          price?: number | null
          removed_at?: string | null
          title?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listing_statistic_i_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_listing_templates: {
        Row: {
          created_at: string
          created_by: string
          fields: NonNullable<Json>
          id: number
          name: string
          revision: number
          updated_at: string
          workspace_id: string
          marketplace_listing_template_document: Json | null
        }
        ComputedFields: "marketplace_listing_template_document"
        Insert: {
          created_at?: string
          created_by: string
          fields: NonNullable<Json>
          id?: never
          name: string
          revision?: number
          updated_at?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          fields?: NonNullable<Json>
          id?: never
          name?: string
          revision?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_listing_templates_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_local_extension_grants: {
        Row: {
          approved_by: string
          connection_id: string
          expires_at: string
          external_account_id: string
          grant_generation: number
          id: number
          inbox_next_page: number
          last_seen_at: string | null
          messages_read: boolean
          messages_send: boolean
          revoked_at: string | null
          token_hash: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          approved_by: string
          connection_id: string
          expires_at: string
          external_account_id: string
          grant_generation?: number
          id?: never
          inbox_next_page?: number
          last_seen_at?: string | null
          messages_read?: boolean
          messages_send?: boolean
          revoked_at?: string | null
          token_hash: string
          workspace_id: string
        }
        Update: {
          approved_by?: string
          connection_id?: string
          expires_at?: string
          external_account_id?: string
          grant_generation?: number
          id?: never
          inbox_next_page?: number
          last_seen_at?: string | null
          messages_read?: boolean
          messages_send?: boolean
          revoked_at?: string | null
          token_hash?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_local_extension_gra_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_local_message_outbox: {
        Row: {
          attachment_base64: string | null
          attachment_mime_type: string | null
          attachment_name: string | null
          claim_token: string | null
          cloud_authorization_version: number | null
          cloud_browser_session_id: string | null
          cloud_runner_id: string | null
          cloud_worker_epoch: number | null
          cloud_worker_id: string | null
          connection_id: string
          conversation_id: string
          created_at: string
          error_code: string | null
          execution_mode: string
          external_account_id: string
          external_conversation_id: string
          external_message_id: string | null
          grant_generation: number | null
          id: string
          lease_expires_at: string | null
          message_text: string
          payload_hash: string
          queue_order: number
          request_id: string
          requested_by: string
          started_at: string | null
          state: string
          updated_at: string
          workspace_id: string
          marketplace_local_message_public: Json | null
        }
        ComputedFields: "marketplace_local_message_public"
        Insert: {
          attachment_base64?: string | null
          attachment_mime_type?: string | null
          attachment_name?: string | null
          claim_token?: string | null
          cloud_authorization_version?: number | null
          cloud_browser_session_id?: string | null
          cloud_runner_id?: string | null
          cloud_worker_epoch?: number | null
          cloud_worker_id?: string | null
          connection_id: string
          conversation_id: string
          created_at?: string
          error_code?: string | null
          execution_mode?: string
          external_account_id: string
          external_conversation_id: string
          external_message_id?: string | null
          grant_generation?: number | null
          id?: string
          lease_expires_at?: string | null
          message_text: string
          payload_hash: string
          queue_order?: number
          request_id: string
          requested_by: string
          started_at?: string | null
          state?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          attachment_base64?: string | null
          attachment_mime_type?: string | null
          attachment_name?: string | null
          claim_token?: string | null
          cloud_authorization_version?: number | null
          cloud_browser_session_id?: string | null
          cloud_runner_id?: string | null
          cloud_worker_epoch?: number | null
          cloud_worker_id?: string | null
          connection_id?: string
          conversation_id?: string
          created_at?: string
          error_code?: string | null
          execution_mode?: string
          external_account_id?: string
          external_conversation_id?: string
          external_message_id?: string | null
          grant_generation?: number | null
          id?: string
          lease_expires_at?: string | null
          message_text?: string
          payload_hash?: string
          queue_order?: number
          request_id?: string
          requested_by?: string
          started_at?: string | null
          state?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_local_message_out_workspace_id_connection_id_c_fkey"
            columns: ["workspace_id", "connection_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_local_message_out_workspace_id_connection_id_c_fkey"
            columns: ["workspace_id", "connection_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_local_message_outbo_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_local_message_outbox_cloud_browser_session_id_fkey"
            columns: ["cloud_browser_session_id"]
            isOneToOne: false
            referencedRelation: "marketplace_browser_sessions"
            referencedColumns: ["public_id"]
          },
        ]
      }
      marketplace_message_notification_baselines: {
        Row: {
          connection_id: string
          external_account_id: string
          first_observed_at: string
          id: number
          last_observed_at: string
          system_events_since: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          external_account_id: string
          first_observed_at: string
          id?: never
          last_observed_at: string
          system_events_since?: string
          workspace_id: string
        }
        Update: {
          connection_id?: string
          external_account_id?: string
          first_observed_at?: string
          id?: never
          last_observed_at?: string
          system_events_since?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_message_notificatio_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_message_notification_settings: {
        Row: {
          categories: NonNullable<Json>
          category_enabled_since: NonNullable<Json>
          connection_id: string
          enabled: boolean
          enabled_since: string | null
          id: number
          version: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          categories?: NonNullable<Json>
          category_enabled_since?: NonNullable<Json>
          connection_id: string
          enabled?: boolean
          enabled_since?: string | null
          id?: never
          version?: number
          workspace_id: string
        }
        Update: {
          categories?: NonNullable<Json>
          category_enabled_since?: NonNullable<Json>
          connection_id?: string
          enabled?: boolean
          enabled_since?: string | null
          id?: never
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_message_notificati_workspace_id_connection_id_fkey2"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_message_notifications: {
        Row: {
          cleared_at: string | null
          connection_id: string
          conversation_id: string | null
          external_account_id: string
          external_conversation_id: string
          external_event_id: string
          id: number
          notification_kind: string | null
          notified_at: string | null
          observed_at: string
          occurred_at: string
          read: boolean
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          cleared_at?: string | null
          connection_id: string
          conversation_id?: string | null
          external_account_id: string
          external_conversation_id: string
          external_event_id: string
          id?: never
          notification_kind?: string | null
          notified_at?: string | null
          observed_at: string
          occurred_at: string
          read?: boolean
          workspace_id: string
        }
        Update: {
          cleared_at?: string | null
          connection_id?: string
          conversation_id?: string | null
          external_account_id?: string
          external_conversation_id?: string
          external_event_id?: string
          id?: never
          notification_kind?: string | null
          notified_at?: string | null
          observed_at?: string
          occurred_at?: string
          read?: boolean
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_message_notificat_workspace_id_connection_id_c_fkey"
            columns: ["workspace_id", "connection_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_message_notificat_workspace_id_connection_id_c_fkey"
            columns: ["workspace_id", "connection_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_message_notificati_workspace_id_connection_id_fkey1"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_native_favorite_notifications: {
        Row: {
          actor_avatar_url: string | null
          actor_feedback_count: number | null
          actor_feedback_reputation: number | null
          actor_id: string | null
          actor_last_active_at: string | null
          actor_name: string | null
          cleared: boolean
          connection_id: string
          entry_id: string
          event_at: string
          evidence_conflict: boolean
          external_event_id: string
          id: string
          item_id: string
          owner_account_id: string
          read: boolean
          title: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          actor_avatar_url?: string | null
          actor_feedback_count?: number | null
          actor_feedback_reputation?: number | null
          actor_id?: string | null
          actor_last_active_at?: string | null
          actor_name?: string | null
          cleared?: boolean
          connection_id: string
          entry_id: string
          event_at: string
          evidence_conflict?: boolean
          external_event_id: string
          id?: string
          item_id: string
          owner_account_id: string
          read?: boolean
          title: string
          workspace_id: string
        }
        Update: {
          actor_avatar_url?: string | null
          actor_feedback_count?: number | null
          actor_feedback_reputation?: number | null
          actor_id?: string | null
          actor_last_active_at?: string | null
          actor_name?: string | null
          cleared?: boolean
          connection_id?: string
          entry_id?: string
          event_at?: string
          evidence_conflict?: boolean
          external_event_id?: string
          id?: string
          item_id?: string
          owner_account_id?: string
          read?: boolean
          title?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_native_favorite_not_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_negotiation_jobs: {
        Row: {
          action: string
          automated: boolean
          claim_token: string | null
          cloud_authorization_version: number | null
          cloud_browser_session_id: string | null
          cloud_runner_id: string | null
          cloud_worker_epoch: number | null
          cloud_worker_id: string | null
          command: NonNullable<Json>
          connection_id: string
          conversation_id: string
          created_at: string
          delay_seconds: number
          due_at: string | null
          error_code: string | null
          event_name: string
          execution_mode: string
          external_account_id: string
          external_id: string | null
          finished_at: string | null
          grant_generation: number | null
          id: string
          lease_expires_at: string | null
          message_id: string | null
          predecessor_id: string | null
          queue_order: number
          request_id: string | null
          requested_by: string
          setting_version: number | null
          source_key: string
          source_offer: Json | null
          started_at: string | null
          state: string
          step_index: number
          thread_id: string | null
          updated_at: string
          workspace_id: string
          marketplace_negotiation_job_valid: boolean | null
        }
        ComputedFields: "marketplace_negotiation_job_valid"
        Insert: {
          action: string
          automated: boolean
          claim_token?: string | null
          cloud_authorization_version?: number | null
          cloud_browser_session_id?: string | null
          cloud_runner_id?: string | null
          cloud_worker_epoch?: number | null
          cloud_worker_id?: string | null
          command: NonNullable<Json>
          connection_id: string
          conversation_id: string
          created_at?: string
          delay_seconds?: number
          due_at?: string | null
          error_code?: string | null
          event_name: string
          execution_mode: string
          external_account_id: string
          external_id?: string | null
          finished_at?: string | null
          grant_generation?: number | null
          id?: string
          lease_expires_at?: string | null
          message_id?: string | null
          predecessor_id?: string | null
          queue_order?: number
          request_id?: string | null
          requested_by: string
          setting_version?: number | null
          source_key: string
          source_offer?: Json | null
          started_at?: string | null
          state?: string
          step_index: number
          thread_id?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          action?: string
          automated?: boolean
          claim_token?: string | null
          cloud_authorization_version?: number | null
          cloud_browser_session_id?: string | null
          cloud_runner_id?: string | null
          cloud_worker_epoch?: number | null
          cloud_worker_id?: string | null
          command?: NonNullable<Json>
          connection_id?: string
          conversation_id?: string
          created_at?: string
          delay_seconds?: number
          due_at?: string | null
          error_code?: string | null
          event_name?: string
          execution_mode?: string
          external_account_id?: string
          external_id?: string | null
          finished_at?: string | null
          grant_generation?: number | null
          id?: string
          lease_expires_at?: string | null
          message_id?: string | null
          predecessor_id?: string | null
          queue_order?: number
          request_id?: string | null
          requested_by?: string
          setting_version?: number | null
          source_key?: string
          source_offer?: Json | null
          started_at?: string | null
          state?: string
          step_index?: number
          thread_id?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_negotiation_jobs_predecessor_id_fkey"
            columns: ["predecessor_id"]
            isOneToOne: false
            referencedRelation: "marketplace_negotiation_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_negotiation_jobs_workspace_id_connection_id_co_fkey"
            columns: ["workspace_id", "connection_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_negotiation_jobs_workspace_id_connection_id_co_fkey"
            columns: ["workspace_id", "connection_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_negotiation_jobs_workspace_id_connection_id_th_fkey"
            columns: ["workspace_id", "connection_id", "thread_id"]
            isOneToOne: false
            referencedRelation: "marketplace_negotiation_threads"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
        ]
      }
      marketplace_negotiation_settings: {
        Row: {
          activated_at: string
          approved_by: string
          cloud_authorization_version: number | null
          config: NonNullable<Json>
          connection_id: string
          enabled: boolean
          execution_mode: string
          external_account_id: string | null
          grant_generation: number | null
          updated_at: string
          version: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string
          approved_by: string
          cloud_authorization_version?: number | null
          config?: NonNullable<Json>
          connection_id: string
          enabled?: boolean
          execution_mode: string
          external_account_id?: string | null
          grant_generation?: number | null
          updated_at?: string
          version?: number
          workspace_id: string
        }
        Update: {
          activated_at?: string
          approved_by?: string
          cloud_authorization_version?: number | null
          config?: NonNullable<Json>
          connection_id?: string
          enabled?: boolean
          execution_mode?: string
          external_account_id?: string | null
          grant_generation?: number | null
          updated_at?: string
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_negotiation_setting_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_negotiation_threads: {
        Row: {
          accepted: boolean
          completed_stages: number
          connection_id: string
          conversation_id: string
          created_at: string
          id: string
          item_id: string
          last_offer_at: string | null
          last_offer_id: string | null
          purchased: boolean
          transaction_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          accepted?: boolean
          completed_stages?: number
          connection_id: string
          conversation_id: string
          created_at?: string
          id?: string
          item_id: string
          last_offer_at?: string | null
          last_offer_id?: string | null
          purchased?: boolean
          transaction_id: string
          workspace_id: string
        }
        Update: {
          accepted?: boolean
          completed_stages?: number
          connection_id?: string
          conversation_id?: string
          created_at?: string
          id?: string
          item_id?: string
          last_offer_at?: string | null
          last_offer_id?: string | null
          purchased?: boolean
          transaction_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_negotiation_threa_workspace_id_connection_id_c_fkey"
            columns: ["workspace_id", "connection_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_negotiation_threa_workspace_id_connection_id_c_fkey"
            columns: ["workspace_id", "connection_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
        ]
      }
      marketplace_operations: {
        Row: {
          authorization_kind: string | null
          authorization_version: number | null
          browser_session_id: string | null
          connection_id: string
          counts: Json | null
          created_at: string
          error_code: string | null
          finished_at: string | null
          heartbeat_at: string | null
          id: string
          kind: string
          lease_expires_at: string | null
          observed_at: string | null
          queue_order: number
          requested_by: string
          runner_id: string | null
          schedule_authorization_version: number | null
          schedule_id: number | null
          source_results: Json | null
          stage: string | null
          stage_progress: Json | null
          started_at: string | null
          state: string
          worker_epoch: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          authorization_kind?: string | null
          authorization_version?: number | null
          browser_session_id?: string | null
          connection_id: string
          counts?: Json | null
          created_at?: string
          error_code?: string | null
          finished_at?: string | null
          heartbeat_at?: string | null
          id?: string
          kind?: string
          lease_expires_at?: string | null
          observed_at?: string | null
          queue_order?: number
          requested_by: string
          runner_id?: string | null
          schedule_authorization_version?: number | null
          schedule_id?: number | null
          source_results?: Json | null
          stage?: string | null
          stage_progress?: Json | null
          started_at?: string | null
          state?: string
          worker_epoch?: number | null
          workspace_id: string
        }
        Update: {
          authorization_kind?: string | null
          authorization_version?: number | null
          browser_session_id?: string | null
          connection_id?: string
          counts?: Json | null
          created_at?: string
          error_code?: string | null
          finished_at?: string | null
          heartbeat_at?: string | null
          id?: string
          kind?: string
          lease_expires_at?: string | null
          observed_at?: string | null
          queue_order?: number
          requested_by?: string
          runner_id?: string | null
          schedule_authorization_version?: number | null
          schedule_id?: number | null
          source_results?: Json | null
          stage?: string | null
          stage_progress?: Json | null
          started_at?: string | null
          state?: string
          worker_epoch?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_operations_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_photo_tryon_templates: {
        Row: {
          byte_size: number
          created_at: string
          created_by: string
          framing: string
          garment_slot: string
          id: string
          mime_type: string
          name: string
          notes: string
          setting: string
          storage_path: string
          style: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          byte_size: number
          created_at?: string
          created_by?: string
          framing?: string
          garment_slot: string
          id?: string
          mime_type: string
          name: string
          notes?: string
          setting?: string
          storage_path: string
          style?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          byte_size?: number
          created_at?: string
          created_by?: string
          framing?: string
          garment_slot?: string
          id?: string
          mime_type?: string
          name?: string
          notes?: string
          setting?: string
          storage_path?: string
          style?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_photo_tryon_templates_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_proxy_changes: {
        Row: {
          action: string
          actor_id: string
          capacity: number | null
          created_at: string
          id: number
          order_id: string | null
          owner_id: string | null
          price_cents: number | null
          request_id: string
          setups: string[]
          source_id: number | null
          state: string
          target_id: number | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          capacity?: number | null
          created_at?: string
          id?: never
          order_id?: string | null
          owner_id?: string | null
          price_cents?: number | null
          request_id: string
          setups?: string[]
          source_id?: number | null
          state: string
          target_id?: number | null
        }
        Update: {
          action?: string
          actor_id?: string
          capacity?: number | null
          created_at?: string
          id?: never
          order_id?: string | null
          owner_id?: string | null
          price_cents?: number | null
          request_id?: string
          setups?: string[]
          source_id?: number | null
          state?: string
          target_id?: number | null
        }
        Relationships: []
      }
      marketplace_reposted_account_entries: {
        Row: {
          connection_id: string
          entry_id: string
          id: number
          reposted_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          entry_id: string
          id?: never
          reposted_at?: string
          workspace_id: string
        }
        Update: {
          connection_id?: string
          entry_id?: string
          id?: never
          reposted_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_reposted_account__workspace_id_connection_id_e_fkey"
            columns: ["workspace_id", "connection_id", "entry_id"]
            isOneToOne: true
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_reposted_account__workspace_id_connection_id_e_fkey"
            columns: ["workspace_id", "connection_id", "entry_id"]
            isOneToOne: true
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
        ]
      }
      marketplace_shipping_labels: {
        Row: {
          byte_size: number
          carrier_name: string | null
          connection_id: string
          created_at: string
          external_conversation_id: string | null
          external_shipment_id: string
          external_transaction_id: string
          fetched_at: string
          id: number
          label_type: string | null
          mime_type: string
          requested_by_flipbase: boolean
          storage_path: string
          title: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          byte_size: number
          carrier_name?: string | null
          connection_id: string
          created_at?: string
          external_conversation_id?: string | null
          external_shipment_id: string
          external_transaction_id: string
          fetched_at?: string
          id?: never
          label_type?: string | null
          mime_type: string
          requested_by_flipbase?: boolean
          storage_path: string
          title: string
          workspace_id: string
        }
        Update: {
          byte_size?: number
          carrier_name?: string | null
          connection_id?: string
          created_at?: string
          external_conversation_id?: string | null
          external_shipment_id?: string
          external_transaction_id?: string
          fetched_at?: string
          id?: never
          label_type?: string | null
          mime_type?: string
          requested_by_flipbase?: boolean
          storage_path?: string
          title?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_shipping_labels_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_sync_schedules: {
        Row: {
          activated_by: string
          authorization_version: number
          connection_id: string
          consecutive_failures: number
          created_at: string
          enabled: boolean
          id: number
          interval_minutes: number
          last_attempt_at: string | null
          last_success_at: string | null
          next_due_at: string | null
          paused_reason: string | null
          resume_after_login: boolean
          retry_after: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          activated_by: string
          authorization_version?: number
          connection_id: string
          consecutive_failures?: number
          created_at?: string
          enabled?: boolean
          id?: never
          interval_minutes?: number
          last_attempt_at?: string | null
          last_success_at?: string | null
          next_due_at?: string | null
          paused_reason?: string | null
          resume_after_login?: boolean
          retry_after?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          activated_by?: string
          authorization_version?: number
          connection_id?: string
          consecutive_failures?: number
          created_at?: string
          enabled?: boolean
          id?: never
          interval_minutes?: number
          last_attempt_at?: string | null
          last_success_at?: string | null
          next_due_at?: string | null
          paused_reason?: string | null
          resume_after_login?: boolean
          retry_after?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_sync_schedules_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_user_settings: {
        Row: {
          ebay: boolean
          id: number
          kleinanzeigen: boolean
          user_id: string
          vinted: boolean
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          ebay?: boolean
          id?: never
          kleinanzeigen?: boolean
          user_id: string
          vinted?: boolean
          workspace_id: string
        }
        Update: {
          ebay?: boolean
          id?: never
          kleinanzeigen?: boolean
          user_id?: string
          vinted?: boolean
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_user_settings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_vinted_account_signals: {
        Row: {
          connection_id: string
          external_account_id: string | null
          first_seen_at: string
          id: number
          last_seen_at: string
          seen_count: number
          signal: NonNullable<Json>
          signature: string
          source: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          external_account_id?: string | null
          first_seen_at?: string
          id?: never
          last_seen_at?: string
          seen_count?: number
          signal: NonNullable<Json>
          signature: string
          source: string
          workspace_id: string
        }
        Update: {
          connection_id?: string
          external_account_id?: string | null
          first_seen_at?: string
          id?: never
          last_seen_at?: string
          seen_count?: number
          signal?: NonNullable<Json>
          signature?: string
          source?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_vinted_account_signals_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_vinted_automation_settings: {
        Row: {
          automation: string
          config: NonNullable<Json>
          enabled: boolean
          id: number
          version: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          automation: string
          config: NonNullable<Json>
          enabled: boolean
          id?: never
          version?: number
          workspace_id: string
        }
        Update: {
          automation?: string
          config?: NonNullable<Json>
          enabled?: boolean
          id?: never
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_vinted_automation_settings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_vinted_notification_preferences: {
        Row: {
          id: number
          preferences: NonNullable<Json>
          section: string
          version: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          preferences: NonNullable<Json>
          section: string
          version?: number
          workspace_id: string
        }
        Update: {
          id?: never
          preferences?: NonNullable<Json>
          section?: string
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_vinted_notification_preferences_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_wallet_balances: {
        Row: {
          available_cents: number
          connection_id: string
          currency: string
          external_account_id: string
          has_bank_account: boolean
          id: number
          observed_at: string
          pending_cents: number
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          available_cents: number
          connection_id: string
          currency: string
          external_account_id: string
          has_bank_account: boolean
          id?: never
          observed_at: string
          pending_cents: number
          updated_at?: string
          workspace_id: string
        }
        Update: {
          available_cents?: number
          connection_id?: string
          currency?: string
          external_account_id?: string
          has_bank_account?: boolean
          id?: never
          observed_at?: string
          pending_cents?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_wallet_balances_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: true
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      marketplace_worker_runtime: {
        Row: {
          broker_capacity: number
          broker_capacity_verified_at: string | null
          expires_at: string
          heartbeat_at: string
          id: number
          worker_epoch: number
          worker_id: string
        }
        ComputedFields: never
        Insert: {
          broker_capacity?: number
          broker_capacity_verified_at?: string | null
          expires_at: string
          heartbeat_at: string
          id?: never
          worker_epoch: number
          worker_id: string
        }
        Update: {
          broker_capacity?: number
          broker_capacity_verified_at?: string | null
          expires_at?: string
          heartbeat_at?: string
          id?: never
          worker_epoch?: number
          worker_id?: string
        }
        Relationships: []
      }
      membership_receipts: {
        Row: {
          account_id: string
          discount_cents: number
          first_order: boolean
          hold_days: number | null
          id: number
          invoice_id: string
          paid_at: string
          paid_cents: number
          partner_id: number | null
          payment_intents: string[]
          recurring: boolean | null
          reward_cents: number | null
          stripe_code_id: string | null
          subscription_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          discount_cents: number
          first_order: boolean
          hold_days?: number | null
          id?: never
          invoice_id: string
          paid_at: string
          paid_cents: number
          partner_id?: number | null
          payment_intents: string[]
          recurring?: boolean | null
          reward_cents?: number | null
          stripe_code_id?: string | null
          subscription_id: string
        }
        Update: {
          account_id?: string
          discount_cents?: number
          first_order?: boolean
          hold_days?: number | null
          id?: never
          invoice_id?: string
          paid_at?: string
          paid_cents?: number
          partner_id?: number | null
          payment_intents?: string[]
          recurring?: boolean | null
          reward_cents?: number | null
          stripe_code_id?: string | null
          subscription_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "membership_receipts_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: true
            referencedRelation: "account_subscription_credit_grants"
            referencedColumns: ["stripe_invoice_id"]
          },
          {
            foreignKeyName: "membership_receipts_partner_id_fkey"
            columns: ["partner_id"]
            isOneToOne: false
            referencedRelation: "referral_partners"
            referencedColumns: ["id"]
          },
        ]
      }
      membership_refunds: {
        Row: {
          id: number
          payment_intent: string
          recorded_at: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          payment_intent: string
          recorded_at?: string
        }
        Update: {
          id?: never
          payment_intent?: string
          recorded_at?: string
        }
        Relationships: []
      }
      number_assignments: {
        Row: {
          assigned_at: string
          entity_id: string
          entity_type: string
          format_snapshot: NonNullable<Json>
          id: number
          record_number: string
          series_id: number
          series_version: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at: string
          entity_id: string
          entity_type: string
          format_snapshot: NonNullable<Json>
          id?: never
          record_number: string
          series_id: number
          series_version: number
          workspace_id: string
        }
        Update: {
          assigned_at?: string
          entity_id?: string
          entity_type?: string
          format_snapshot?: NonNullable<Json>
          id?: never
          record_number?: string
          series_id?: number
          series_version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "number_assignments_series_id_fkey"
            columns: ["series_id"]
            isOneToOne: false
            referencedRelation: "number_series"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "number_assignments_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      number_series: {
        Row: {
          entity_type: string
          id: number
          include_year: boolean
          label: string
          minimum_digits: number
          prefix: string
          reset_yearly: boolean
          separator: string
          start_value: number
          updated_at: string
          updated_by: string | null
          version: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          entity_type: string
          id?: never
          include_year?: boolean
          label: string
          minimum_digits?: number
          prefix: string
          reset_yearly?: boolean
          separator?: string
          start_value?: number
          updated_at?: string
          updated_by?: string | null
          version?: number
          workspace_id: string
        }
        Update: {
          entity_type?: string
          id?: never
          include_year?: boolean
          label?: string
          minimum_digits?: number
          prefix?: string
          reset_yearly?: boolean
          separator?: string
          start_value?: number
          updated_at?: string
          updated_by?: string | null
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "number_series_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      number_series_changes: {
        Row: {
          changed_at: string
          changed_by: string | null
          configuration: NonNullable<Json>
          id: number
          series_id: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          configuration: NonNullable<Json>
          id?: never
          series_id: number
          workspace_id: string
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          configuration?: NonNullable<Json>
          id?: never
          series_id?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "number_series_changes_series_id_fkey"
            columns: ["series_id"]
            isOneToOne: false
            referencedRelation: "number_series"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "number_series_changes_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      number_series_counters: {
        Row: {
          id: number
          last_value: number
          period: number
          series_id: number
        }
        ComputedFields: never
        Insert: {
          id?: never
          last_value: number
          period: number
          series_id: number
        }
        Update: {
          id?: never
          last_value?: number
          period?: number
          series_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "number_series_counters_series_id_fkey"
            columns: ["series_id"]
            isOneToOne: false
            referencedRelation: "number_series"
            referencedColumns: ["id"]
          },
        ]
      }
      offline_purchase_entries: {
        Row: {
          captured_at: string
          category: string | null
          condition: string | null
          created_at: string
          estimated_resale_price: number
          id: string
          location_name: string
          notes: string | null
          photo_data_url: string | null
          purchase_price: number
          sync_status: string
          title: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          captured_at?: string
          category?: string | null
          condition?: string | null
          created_at?: string
          estimated_resale_price?: number
          id?: string
          location_name?: string
          notes?: string | null
          photo_data_url?: string | null
          purchase_price?: number
          sync_status?: string
          title: string
          workspace_id: string
        }
        Update: {
          captured_at?: string
          category?: string | null
          condition?: string | null
          created_at?: string
          estimated_resale_price?: number
          id?: string
          location_name?: string
          notes?: string | null
          photo_data_url?: string | null
          purchase_price?: number
          sync_status?: string
          title?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "offline_purchase_entries_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      partner_payouts: {
        Row: {
          correction_ids: number[]
          created_by: string
          id: number
          paid_at: string
          paid_cents: number
          partner_id: number
          receipt_ids: number[]
          request_id: string
        }
        ComputedFields: never
        Insert: {
          correction_ids: number[]
          created_by: string
          id?: never
          paid_at?: string
          paid_cents: number
          partner_id: number
          receipt_ids: number[]
          request_id: string
        }
        Update: {
          correction_ids?: number[]
          created_by?: string
          id?: never
          paid_at?: string
          paid_cents?: number
          partner_id?: number
          receipt_ids?: number[]
          request_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "partner_payouts_partner_id_fkey"
            columns: ["partner_id"]
            isOneToOne: false
            referencedRelation: "referral_partners"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_error_events: {
        Row: {
          account_label: string | null
          area: string
          code: string
          detail: NonNullable<Json>
          id: number
          message: string | null
          occurred_at: string
          reference_id: string | null
          severity: string
          source: string
          user_id: string | null
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          account_label?: string | null
          area: string
          code: string
          detail?: NonNullable<Json>
          id?: never
          message?: string | null
          occurred_at?: string
          reference_id?: string | null
          severity?: string
          source: string
          user_id?: string | null
          workspace_id?: string | null
        }
        Update: {
          account_label?: string | null
          area?: string
          code?: string
          detail?: NonNullable<Json>
          id?: never
          message?: string | null
          occurred_at?: string
          reference_id?: string | null
          severity?: string
          source?: string
          user_id?: string | null
          workspace_id?: string | null
        }
        Relationships: []
      }
      platform_error_reads: {
        Row: {
          event_id: number | null
          id: number
          operator_id: string
          seen_at: string
        }
        ComputedFields: never
        Insert: {
          event_id?: number | null
          id?: never
          operator_id: string
          seen_at?: string
        }
        Update: {
          event_id?: number | null
          id?: never
          operator_id?: string
          seen_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_error_reads_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "platform_error_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_error_reads_operator_id_fkey"
            columns: ["operator_id"]
            isOneToOne: false
            referencedRelation: "platform_operators"
            referencedColumns: ["user_id"]
          },
        ]
      }
      platform_feature_switches: {
        Row: {
          enabled: boolean
          feature_key: string
          maintenance_message: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          feature_key: string
          maintenance_message?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          enabled?: boolean
          feature_key?: string
          maintenance_message?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      platform_memberships: {
        Row: {
          accepted_at: string | null
          created_at: string
          expires_at: string
          id: number
          invited_by: string | null
          role_id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          created_at?: string
          expires_at?: string
          id?: never
          invited_by?: string | null
          role_id: number
          user_id: string
        }
        Update: {
          accepted_at?: string | null
          created_at?: string
          expires_at?: string
          id?: never
          invited_by?: string | null
          role_id?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_memberships_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "platform_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_operators: {
        Row: {
          created_at: string
          note: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          note?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          note?: string | null
          user_id?: string
        }
        Relationships: []
      }
      platform_owners: {
        Row: {
          id: number
          singleton: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          singleton?: boolean
          user_id: string
        }
        Update: {
          id?: never
          singleton?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_owners_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "platform_operators"
            referencedColumns: ["user_id"]
          },
        ]
      }
      platform_roles: {
        Row: {
          code: string | null
          id: number
          name: string
          permissions: string[]
        }
        ComputedFields: never
        Insert: {
          code?: string | null
          id?: never
          name: string
          permissions: string[]
        }
        Update: {
          code?: string | null
          id?: never
          name?: string
          permissions?: string[]
        }
        Relationships: []
      }
      platform_team_events: {
        Row: {
          action: string
          actor_id: string | null
          after_role: string | null
          before_role: string | null
          created_at: string
          id: number
          subject_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          after_role?: string | null
          before_role?: string | null
          created_at?: string
          id?: never
          subject_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          after_role?: string | null
          before_role?: string | null
          created_at?: string
          id?: never
          subject_id?: string | null
        }
        Relationships: []
      }
      price_tracked_items: {
        Row: {
          alert_triggered: string
          category: string | null
          created_at: string
          current_market_average: number
          current_market_lowest: number
          current_our_price: number
          id: string
          inventory_item_id: string | null
          is_tracking_active: boolean
          last_checked_at: string
          lowest_competitor_platform: string | null
          lowest_competitor_title: string | null
          lowest_competitor_url: string | null
          market_data_verified: boolean
          price_difference_percent: number
          price_history: NonNullable<Json>
          price_trend: string
          recommended_price: number
          title: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          alert_triggered?: string
          category?: string | null
          created_at?: string
          current_market_average?: number
          current_market_lowest?: number
          current_our_price?: number
          id?: string
          inventory_item_id?: string | null
          is_tracking_active?: boolean
          last_checked_at?: string
          lowest_competitor_platform?: string | null
          lowest_competitor_title?: string | null
          lowest_competitor_url?: string | null
          market_data_verified?: boolean
          price_difference_percent?: number
          price_history?: NonNullable<Json>
          price_trend?: string
          recommended_price?: number
          title: string
          workspace_id: string
        }
        Update: {
          alert_triggered?: string
          category?: string | null
          created_at?: string
          current_market_average?: number
          current_market_lowest?: number
          current_our_price?: number
          id?: string
          inventory_item_id?: string | null
          is_tracking_active?: boolean
          last_checked_at?: string
          lowest_competitor_platform?: string | null
          lowest_competitor_title?: string | null
          lowest_competitor_url?: string | null
          market_data_verified?: boolean
          price_difference_percent?: number
          price_history?: NonNullable<Json>
          price_trend?: string
          recommended_price?: number
          title?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "price_tracked_items_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["workspace_id", "inventory_item_id"]
          },
          {
            foreignKeyName: "price_tracked_items_inventory_item_id_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "price_tracked_items_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      privacy_archives: {
        Row: {
          archived_at: string
          archived_by: string
          body: string
          created_at: string
          document_year: number
          email: string
          expires_at: string
          id: number
          image: string | null
          kind: string
          message_id: number
          staff: boolean
          ticket_id: number
          title: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string
          archived_by: string
          body: string
          created_at: string
          document_year: number
          email: string
          expires_at: string
          id?: never
          image?: string | null
          kind: string
          message_id: number
          staff: boolean
          ticket_id: number
          title: string
        }
        Update: {
          archived_at?: string
          archived_by?: string
          body?: string
          created_at?: string
          document_year?: number
          email?: string
          expires_at?: string
          id?: never
          image?: string | null
          kind?: string
          message_id?: number
          staff?: boolean
          ticket_id?: number
          title?: string
        }
        Relationships: []
      }
      privacy_events: {
        Row: {
          action: string
          created_at: string
          id: number
          operator_id: string
          reference_id: number
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          id?: never
          operator_id: string
          reference_id: number
        }
        Update: {
          action?: string
          created_at?: string
          id?: never
          operator_id?: string
          reference_id?: number
        }
        Relationships: []
      }
      privacy_holds: {
        Row: {
          created_at: string
          created_by: string
          entity: string
          id: number
          kind: string
          reason: string
          released_at: string | null
          until_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          entity: string
          id?: never
          kind: string
          reason: string
          released_at?: string | null
          until_at: string
        }
        Update: {
          created_at?: string
          created_by?: string
          entity?: string
          id?: never
          kind?: string
          reason?: string
          released_at?: string | null
          until_at?: string
        }
        Relationships: []
      }
      privacy_requests: {
        Row: {
          answer: string | null
          body: string
          closed_at: string | null
          created_at: string
          due_at: string
          email: string
          erased_at: string | null
          id: number
          kind: string
          reminded_at: string | null
          status: string
          subject_id: string
          privacy_case_summary: Json | null
        }
        ComputedFields: "privacy_case_summary"
        Insert: {
          answer?: string | null
          body: string
          closed_at?: string | null
          created_at?: string
          due_at: string
          email: string
          erased_at?: string | null
          id?: never
          kind: string
          reminded_at?: string | null
          status?: string
          subject_id: string
        }
        Update: {
          answer?: string | null
          body?: string
          closed_at?: string | null
          created_at?: string
          due_at?: string
          email?: string
          erased_at?: string | null
          id?: never
          kind?: string
          reminded_at?: string | null
          status?: string
          subject_id?: string
        }
        Relationships: []
      }
      privacy_schedule: {
        Row: {
          failed_at: string | null
          id: number
          introduced_at: string
          last_success: string | null
        }
        ComputedFields: never
        Insert: {
          failed_at?: string | null
          id?: never
          introduced_at?: string
          last_success?: string | null
        }
        Update: {
          failed_at?: string | null
          id?: never
          introduced_at?: string
          last_success?: string | null
        }
        Relationships: []
      }
      privacy_ticket_reviews: {
        Row: {
          id: number
          reviewed_at: string
          reviewed_by: string
          ticket_id: number
        }
        ComputedFields: never
        Insert: {
          id?: never
          reviewed_at?: string
          reviewed_by: string
          ticket_id: number
        }
        Update: {
          id?: never
          reviewed_at?: string
          reviewed_by?: string
          ticket_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "privacy_ticket_reviews_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: true
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      product_categories: {
        Row: {
          full_name: string
          id: string
          is_deprecated: boolean
          is_leaf: boolean
          level: number
          name: string
          parent_id: string | null
          taxonomy_version: string
        }
        ComputedFields: never
        Insert: {
          full_name: string
          id: string
          is_deprecated?: boolean
          is_leaf?: boolean
          level: number
          name: string
          parent_id?: string | null
          taxonomy_version: string
        }
        Update: {
          full_name?: string
          id?: string
          is_deprecated?: boolean
          is_leaf?: boolean
          level?: number
          name?: string
          parent_id?: string | null
          taxonomy_version?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "product_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          email: string | null
          full_name: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      purchase_costs: {
        Row: {
          allocation_method: string
          amount: number
          created_at: string
          description: string | null
          id: string
          purchase_id: string
          target_purchase_line_id: string | null
          tax_treatment: string | null
          type: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          allocation_method?: string
          amount: number
          created_at?: string
          description?: string | null
          id?: string
          purchase_id: string
          target_purchase_line_id?: string | null
          tax_treatment?: string | null
          type: string
          workspace_id: string
        }
        Update: {
          allocation_method?: string
          amount?: number
          created_at?: string
          description?: string | null
          id?: string
          purchase_id?: string
          target_purchase_line_id?: string | null
          tax_treatment?: string | null
          type?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_costs_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_costs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_costs_workspace_purchase_fkey"
            columns: ["workspace_id", "purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "purchase_costs_workspace_target_purchase_line_fkey"
            columns: ["workspace_id", "target_purchase_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_lines"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      purchase_documents: {
        Row: {
          company_snapshot: Json | null
          created_at: string
          created_by: string | null
          document_type: string
          file_size: number
          id: string
          mime_type: string
          original_file_name: string
          purchase_id: string
          source_finalized_at: string | null
          storage_path: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          company_snapshot?: Json | null
          created_at?: string
          created_by?: string | null
          document_type: string
          file_size: number
          id?: string
          mime_type: string
          original_file_name: string
          purchase_id: string
          source_finalized_at?: string | null
          storage_path: string
          workspace_id: string
        }
        Update: {
          company_snapshot?: Json | null
          created_at?: string
          created_by?: string | null
          document_type?: string
          file_size?: number
          id?: string
          mime_type?: string
          original_file_name?: string
          purchase_id?: string
          source_finalized_at?: string | null
          storage_path?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_documents_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_documents_workspace_id_purchase_id_fkey"
            columns: ["workspace_id", "purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      purchase_lines: {
        Row: {
          allocated_additional_cost: number
          allocated_total_cost: number
          catalog_product_id: string | null
          condition_snapshot: string | null
          created_at: string
          ean_snapshot: string | null
          estimated_market_value: number | null
          id: string
          is_package: boolean
          line_kind: string
          line_total: number | null
          ordered_quantity: number
          position_kind: string
          price_mode: string
          purchase_id: string
          received_quantity: number
          title_snapshot: string
          unit_purchase_price: number | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          allocated_additional_cost?: number
          allocated_total_cost?: number
          catalog_product_id?: string | null
          condition_snapshot?: string | null
          created_at?: string
          ean_snapshot?: string | null
          estimated_market_value?: number | null
          id?: string
          is_package?: boolean
          line_kind: string
          line_total?: number | null
          ordered_quantity: number
          position_kind?: string
          price_mode?: string
          purchase_id: string
          received_quantity?: number
          title_snapshot: string
          unit_purchase_price?: number | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          allocated_additional_cost?: number
          allocated_total_cost?: number
          catalog_product_id?: string | null
          condition_snapshot?: string | null
          created_at?: string
          ean_snapshot?: string | null
          estimated_market_value?: number | null
          id?: string
          is_package?: boolean
          line_kind?: string
          line_total?: number | null
          ordered_quantity?: number
          position_kind?: string
          price_mode?: string
          purchase_id?: string
          received_quantity?: number
          title_snapshot?: string
          unit_purchase_price?: number | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_lines_catalog_product_id_fkey"
            columns: ["catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_lines_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_lines_workspace_catalog_product_fkey"
            columns: ["workspace_id", "catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "purchase_lines_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_lines_workspace_purchase_fkey"
            columns: ["workspace_id", "purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      purchase_package_capture_requests: {
        Row: {
          created_at: string
          id: number
          purchase_line_id: string
          request_id: string
          request_items: NonNullable<Json>
          response: NonNullable<Json>
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          purchase_line_id: string
          request_id: string
          request_items: NonNullable<Json>
          response: NonNullable<Json>
          workspace_id: string
        }
        Update: {
          created_at?: string
          id?: never
          purchase_line_id?: string
          request_id?: string
          request_items?: NonNullable<Json>
          response?: NonNullable<Json>
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_package_capture_requ_workspace_id_purchase_line_i_fkey"
            columns: ["workspace_id", "purchase_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_lines"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "purchase_package_capture_requests_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_receipt_requests: {
        Row: {
          created_at: string
          id: string
          purchase_id: string
          request_id: string
          request_lines: NonNullable<Json>
          response: NonNullable<Json>
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id: string
          purchase_id: string
          request_id: string
          request_lines: NonNullable<Json>
          response: NonNullable<Json>
          workspace_id: string
        }
        Update: {
          created_at?: string
          id?: string
          purchase_id?: string
          request_id?: string
          request_lines?: NonNullable<Json>
          response?: NonNullable<Json>
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_receipt_requests_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_receipt_requests_workspace_id_purchase_id_fkey"
            columns: ["workspace_id", "purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      purchases: {
        Row: {
          arrived_at: string | null
          content_status: string
          cost_allocation_mode: string
          created_at: string
          discount_amount: number
          entry_status: string
          estimated_delivery: string | null
          finalized_at: string | null
          finalized_by: string | null
          id: string
          notes: string | null
          numbered_at: string | null
          numbering_series_id: number | null
          numbering_version: number | null
          pricing_mode: string | null
          purchase_date: string
          purchase_price: number | null
          receipt_mode: string
          receiving_status: string
          record_number: string | null
          request_id: string | null
          seller_address_extra: string | null
          seller_city: string | null
          seller_country_code: string | null
          seller_details_version: number
          seller_name: string | null
          seller_postal_code: string | null
          seller_street: string | null
          seller_type: string | null
          shipment_status: string
          source_id: string | null
          supplier_id: string | null
          supplier_reference: string | null
          title: string
          total_purchase_cost: number | null
          tracking_carrier: string | null
          tracking_number: string | null
          tracking_status: string
          type: string
          updated_at: string
          workspace_id: string
          purchase_seller_details_snapshot: Json | null
        }
        ComputedFields: "purchase_seller_details_snapshot"
        Insert: {
          arrived_at?: string | null
          content_status?: string
          cost_allocation_mode?: string
          created_at?: string
          discount_amount?: number
          entry_status?: string
          estimated_delivery?: string | null
          finalized_at?: string | null
          finalized_by?: string | null
          id?: string
          notes?: string | null
          numbered_at?: string | null
          numbering_series_id?: number | null
          numbering_version?: number | null
          pricing_mode?: string | null
          purchase_date?: string
          purchase_price?: number | null
          receipt_mode?: string
          receiving_status?: string
          record_number?: string | null
          request_id?: string | null
          seller_address_extra?: string | null
          seller_city?: string | null
          seller_country_code?: string | null
          seller_details_version?: number
          seller_name?: string | null
          seller_postal_code?: string | null
          seller_street?: string | null
          seller_type?: string | null
          shipment_status?: string
          source_id?: string | null
          supplier_id?: string | null
          supplier_reference?: string | null
          title: string
          total_purchase_cost?: number | null
          tracking_carrier?: string | null
          tracking_number?: string | null
          tracking_status?: string
          type: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          arrived_at?: string | null
          content_status?: string
          cost_allocation_mode?: string
          created_at?: string
          discount_amount?: number
          entry_status?: string
          estimated_delivery?: string | null
          finalized_at?: string | null
          finalized_by?: string | null
          id?: string
          notes?: string | null
          numbered_at?: string | null
          numbering_series_id?: number | null
          numbering_version?: number | null
          pricing_mode?: string | null
          purchase_date?: string
          purchase_price?: number | null
          receipt_mode?: string
          receiving_status?: string
          record_number?: string | null
          request_id?: string | null
          seller_address_extra?: string | null
          seller_city?: string | null
          seller_country_code?: string | null
          seller_details_version?: number
          seller_name?: string | null
          seller_postal_code?: string | null
          seller_street?: string | null
          seller_type?: string | null
          shipment_status?: string
          source_id?: string | null
          supplier_id?: string | null
          supplier_reference?: string | null
          title?: string
          total_purchase_cost?: number | null
          tracking_carrier?: string | null
          tracking_number?: string | null
          tracking_status?: string
          type?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchases_numbering_series_id_fkey"
            columns: ["numbering_series_id"]
            isOneToOne: false
            referencedRelation: "number_series"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_workspace_source_fkey"
            columns: ["workspace_id", "source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "purchases_workspace_supplier_fkey"
            columns: ["workspace_id", "supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      push_worker_runtime_status: {
        Row: {
          configuration_error: number
          enabled: boolean
          id: number
          reported_at: string
          retry: number
          waiting: number
        }
        ComputedFields: never
        Insert: {
          configuration_error: number
          enabled: boolean
          id?: number
          reported_at: string
          retry: number
          waiting: number
        }
        Update: {
          configuration_error?: number
          enabled?: boolean
          id?: number
          reported_at?: string
          retry?: number
          waiting?: number
        }
        Relationships: []
      }
      record_comments: {
        Row: {
          author_id: string
          body: string
          created_at: string
          id: string
          purchase_id: string | null
          sale_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          author_id: string
          body: string
          created_at?: string
          id?: string
          purchase_id?: string | null
          sale_id?: string | null
          workspace_id: string
        }
        Update: {
          author_id?: string
          body?: string
          created_at?: string
          id?: string
          purchase_id?: string | null
          sale_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "record_comments_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "record_comments_purchase_fkey"
            columns: ["workspace_id", "purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "record_comments_sale_fkey"
            columns: ["workspace_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "record_comments_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_partners: {
        Row: {
          created_at: string
          created_by: string
          handle: string
          hold_days: number
          id: number
          name: string
          recurring: boolean
          reward_cents: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          handle: string
          hold_days?: number
          id?: never
          name: string
          recurring: boolean
          reward_cents: number
        }
        Update: {
          created_at?: string
          created_by?: string
          handle?: string
          hold_days?: number
          id?: never
          name?: string
          recurring?: boolean
          reward_cents?: number
        }
        Relationships: []
      }
      research_comparables: {
        Row: {
          condition: string | null
          created_at: string
          external_id: string | null
          id: string
          is_sold: boolean
          listed_at: string | null
          platform: string
          price: number
          research_id: string
          similarity_score: number
          sold_at: string | null
          title: string
          url: string | null
        }
        ComputedFields: never
        Insert: {
          condition?: string | null
          created_at?: string
          external_id?: string | null
          id?: string
          is_sold?: boolean
          listed_at?: string | null
          platform: string
          price: number
          research_id: string
          similarity_score?: number
          sold_at?: string | null
          title: string
          url?: string | null
        }
        Update: {
          condition?: string | null
          created_at?: string
          external_id?: string | null
          id?: string
          is_sold?: boolean
          listed_at?: string | null
          platform?: string
          price?: number
          research_id?: string
          similarity_score?: number
          sold_at?: string | null
          title?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "research_comparables_research_id_fkey"
            columns: ["research_id"]
            isOneToOne: false
            referencedRelation: "market_research"
            referencedColumns: ["id"]
          },
        ]
      }
      research_queries: {
        Row: {
          avg_price: number
          created_at: string
          id: string
          max_price: number
          median_price: number
          min_price: number
          query_text: string
          result_count: number
          source: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          avg_price?: number
          created_at?: string
          id?: string
          max_price?: number
          median_price?: number
          min_price?: number
          query_text: string
          result_count?: number
          source?: string
          workspace_id: string
        }
        Update: {
          avg_price?: number
          created_at?: string
          id?: string
          max_price?: number
          median_price?: number
          min_price?: number
          query_text?: string
          result_count?: number
          source?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "research_queries_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      returns: {
        Row: {
          buyer_name: string | null
          created_at: string
          credit_note_number: string
          credit_note_snapshot: Json | null
          id: string
          inventory_item_id: string | null
          is_full_refund: boolean
          notes: string | null
          reason: string
          refund_amount: number
          restock_action: string
          return_date: string
          sale_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          buyer_name?: string | null
          created_at?: string
          credit_note_number: string
          credit_note_snapshot?: Json | null
          id?: string
          inventory_item_id?: string | null
          is_full_refund?: boolean
          notes?: string | null
          reason: string
          refund_amount?: number
          restock_action?: string
          return_date?: string
          sale_id: string
          workspace_id: string
        }
        Update: {
          buyer_name?: string | null
          created_at?: string
          credit_note_number?: string
          credit_note_snapshot?: Json | null
          id?: string
          inventory_item_id?: string | null
          is_full_refund?: boolean
          notes?: string | null
          reason?: string
          refund_amount?: number
          restock_action?: string
          return_date?: string
          sale_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "returns_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["inventory_item_id"]
          },
          {
            foreignKeyName: "returns_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "returns_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "returns_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_booking_requests: {
        Row: {
          booking_key: string
          created_at: string
          request: NonNullable<Json>
          result: NonNullable<Json>
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          booking_key: string
          created_at?: string
          request: NonNullable<Json>
          result: NonNullable<Json>
          workspace_id: string
        }
        Update: {
          booking_key?: string
          created_at?: string
          request?: NonNullable<Json>
          result?: NonNullable<Json>
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_booking_requests_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_corrections: {
        Row: {
          created_at: string
          document: Json | null
          id: string
          original_sale_id: string
          reason: string
          replacement_sale_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document?: Json | null
          id?: string
          original_sale_id: string
          reason: string
          replacement_sale_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          document?: Json | null
          id?: string
          original_sale_id?: string
          reason?: string
          replacement_sale_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_corrections_original_sale_id_fkey"
            columns: ["original_sale_id"]
            isOneToOne: true
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_corrections_replacement_sale_id_fkey"
            columns: ["replacement_sale_id"]
            isOneToOne: true
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_corrections_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_cost_entries: {
        Row: {
          amount: number
          category: string
          created_at: string
          description: string | null
          id: string
          sale_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          category: string
          created_at?: string
          description?: string | null
          id?: string
          sale_id: string
          workspace_id: string
        }
        Update: {
          amount?: number
          category?: string
          created_at?: string
          description?: string | null
          id?: string
          sale_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_cost_entries_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_cost_entries_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_cost_entries_workspace_sale_fkey"
            columns: ["workspace_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      sale_drafts: {
        Row: {
          created_at: string
          created_by: string | null
          draft: NonNullable<Json>
          id: string
          sale_amount: number
          title: string
          updated_at: string
          vinted_source_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          draft: NonNullable<Json>
          id?: string
          sale_amount?: number
          title?: string
          updated_at?: string
          vinted_source_id?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          draft?: NonNullable<Json>
          id?: string
          sale_amount?: number
          title?: string
          updated_at?: string
          vinted_source_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_drafts_vinted_source_fk"
            columns: ["workspace_id", "vinted_source_id"]
            isOneToOne: false
            referencedRelation: "vinted_sale_draft_sources"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "sale_drafts_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_line_lot_allocations: {
        Row: {
          active_allocated_cost: number | null
          active_tax_unit_costs: number[] | null
          active_unit_costs: number[] | null
          allocated_cost: number
          consumption_sequence: number | null
          created_at: string
          id: string
          quantity: number
          sale_line_id: string
          stock_lot_id: string
          tax_cost_allocations: Json | null
          tax_purchase_cost: number | null
          unit_cost: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          active_allocated_cost?: number | null
          active_tax_unit_costs?: number[] | null
          active_unit_costs?: number[] | null
          allocated_cost?: number
          consumption_sequence?: number | null
          created_at?: string
          id?: string
          quantity: number
          sale_line_id: string
          stock_lot_id: string
          tax_cost_allocations?: Json | null
          tax_purchase_cost?: number | null
          unit_cost: number
          workspace_id: string
        }
        Update: {
          active_allocated_cost?: number | null
          active_tax_unit_costs?: number[] | null
          active_unit_costs?: number[] | null
          allocated_cost?: number
          consumption_sequence?: number | null
          created_at?: string
          id?: string
          quantity?: number
          sale_line_id?: string
          stock_lot_id?: string
          tax_cost_allocations?: Json | null
          tax_purchase_cost?: number | null
          unit_cost?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_line_lot_allocations_sale_line_id_fkey"
            columns: ["sale_line_id"]
            isOneToOne: false
            referencedRelation: "sale_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_line_lot_allocations_stock_lot_id_fkey"
            columns: ["stock_lot_id"]
            isOneToOne: false
            referencedRelation: "stock_lots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_line_lot_allocations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_line_lot_allocations_workspace_sale_line_fkey"
            columns: ["workspace_id", "sale_line_id"]
            isOneToOne: false
            referencedRelation: "sale_lines"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "sale_line_lot_allocations_workspace_stock_lot_fkey"
            columns: ["workspace_id", "stock_lot_id"]
            isOneToOne: false
            referencedRelation: "stock_lots"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      sale_lines: {
        Row: {
          catalog_product_id: string | null
          cost_of_goods_sold: number | null
          created_at: string
          id: string
          inventory_item_id: string | null
          line_total: number
          position_kind: string
          purchase_id: string | null
          quantity: number
          sale_id: string
          tax_cost_allocations: Json | null
          tax_mode: string
          tax_purchase_cost: number | null
          title_snapshot: string
          unit_sale_price: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          catalog_product_id?: string | null
          cost_of_goods_sold?: number | null
          created_at?: string
          id?: string
          inventory_item_id?: string | null
          line_total: number
          position_kind?: string
          purchase_id?: string | null
          quantity: number
          sale_id: string
          tax_cost_allocations?: Json | null
          tax_mode: string
          tax_purchase_cost?: number | null
          title_snapshot: string
          unit_sale_price: number
          workspace_id: string
        }
        Update: {
          catalog_product_id?: string | null
          cost_of_goods_sold?: number | null
          created_at?: string
          id?: string
          inventory_item_id?: string | null
          line_total?: number
          position_kind?: string
          purchase_id?: string | null
          quantity?: number
          sale_id?: string
          tax_cost_allocations?: Json | null
          tax_mode?: string
          tax_purchase_cost?: number | null
          title_snapshot?: string
          unit_sale_price?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_lines_catalog_product_id_fkey"
            columns: ["catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_lines_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["inventory_item_id"]
          },
          {
            foreignKeyName: "sale_lines_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_lines_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_lines_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_lines_workspace_catalog_product_fkey"
            columns: ["workspace_id", "catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "sale_lines_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sale_lines_workspace_inventory_item_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["workspace_id", "inventory_item_id"]
          },
          {
            foreignKeyName: "sale_lines_workspace_inventory_item_fkey"
            columns: ["workspace_id", "inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "sale_lines_workspace_sale_fkey"
            columns: ["workspace_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      sale_platform_settings: {
        Row: {
          id: number
          platforms: NonNullable<Json>
          version: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          platforms: NonNullable<Json>
          version?: number
          workspace_id: string
        }
        Update: {
          id?: never
          platforms?: NonNullable<Json>
          version?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sale_platform_settings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      sales: {
        Row: {
          buyer_notes: string | null
          created_at: string
          external_listing_id: string | null
          external_order_id: string | null
          id: string
          inventory_item_id: string | null
          numbered_at: string | null
          numbering_series_id: number | null
          numbering_version: number | null
          other_costs: number
          packaging_cost: number
          platform: string
          platform_fee: number
          record_number: string | null
          refund_amount: number | null
          returned_at: string | null
          sale_date: string
          sale_price: number
          sale_price_total: number | null
          shipping_cost: number
          shipping_mode: string | null
          shipping_revenue: number
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          buyer_notes?: string | null
          created_at?: string
          external_listing_id?: string | null
          external_order_id?: string | null
          id?: string
          inventory_item_id?: string | null
          numbered_at?: string | null
          numbering_series_id?: number | null
          numbering_version?: number | null
          other_costs?: number
          packaging_cost?: number
          platform: string
          platform_fee?: number
          record_number?: string | null
          refund_amount?: number | null
          returned_at?: string | null
          sale_date?: string
          sale_price?: number
          sale_price_total?: number | null
          shipping_cost?: number
          shipping_mode?: string | null
          shipping_revenue?: number
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
          workspace_id: string
        }
        Update: {
          buyer_notes?: string | null
          created_at?: string
          external_listing_id?: string | null
          external_order_id?: string | null
          id?: string
          inventory_item_id?: string | null
          numbered_at?: string | null
          numbering_series_id?: number | null
          numbering_version?: number | null
          other_costs?: number
          packaging_cost?: number
          platform?: string
          platform_fee?: number
          record_number?: string | null
          refund_amount?: number | null
          returned_at?: string | null
          sale_date?: string
          sale_price?: number
          sale_price_total?: number | null
          shipping_cost?: number
          shipping_mode?: string | null
          shipping_revenue?: number
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["inventory_item_id"]
          },
          {
            foreignKeyName: "sales_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_numbering_series_id_fkey"
            columns: ["numbering_series_id"]
            isOneToOne: false
            referencedRelation: "number_series"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      server_storage_status: {
        Row: {
          available_bytes: number
          id: number
          reported_at: string
          total_bytes: number
          used_bytes: number
        }
        ComputedFields: never
        Insert: {
          available_bytes: number
          id?: number
          reported_at?: string
          total_bytes: number
          used_bytes: number
        }
        Update: {
          available_bytes?: number
          id?: number
          reported_at?: string
          total_bytes?: number
          used_bytes?: number
        }
        Relationships: []
      }
      shipping_orders: {
        Row: {
          bundled_item_titles: string[] | null
          bundled_order_ids: string[] | null
          bundled_orders_snapshot: Json | null
          carrier: string
          carrier_transaction_id: string | null
          created_at: string
          customer: NonNullable<Json>
          id: string
          is_bundled: boolean
          item_condition: string | null
          item_sku: string | null
          item_title: string
          label_price: number | null
          notes: string | null
          order_date: string
          order_number: string
          package_type: string
          platform: string
          sale_id: string | null
          sale_price: number
          shipped_at: string | null
          status: string
          tracking_number: string | null
          tracking_url: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          bundled_item_titles?: string[] | null
          bundled_order_ids?: string[] | null
          bundled_orders_snapshot?: Json | null
          carrier?: string
          carrier_transaction_id?: string | null
          created_at?: string
          customer?: NonNullable<Json>
          id?: string
          is_bundled?: boolean
          item_condition?: string | null
          item_sku?: string | null
          item_title: string
          label_price?: number | null
          notes?: string | null
          order_date?: string
          order_number: string
          package_type: string
          platform: string
          sale_id?: string | null
          sale_price?: number
          shipped_at?: string | null
          status?: string
          tracking_number?: string | null
          tracking_url?: string | null
          workspace_id: string
        }
        Update: {
          bundled_item_titles?: string[] | null
          bundled_order_ids?: string[] | null
          bundled_orders_snapshot?: Json | null
          carrier?: string
          carrier_transaction_id?: string | null
          created_at?: string
          customer?: NonNullable<Json>
          id?: string
          is_bundled?: boolean
          item_condition?: string | null
          item_sku?: string | null
          item_title?: string
          label_price?: number | null
          notes?: string | null
          order_date?: string
          order_number?: string
          package_type?: string
          platform?: string
          sale_id?: string | null
          sale_price?: number
          shipped_at?: string | null
          status?: string
          tracking_number?: string | null
          tracking_url?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shipping_orders_sale_id_fkey"
            columns: ["workspace_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "shipping_orders_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      shop_history_operations: {
        Row: {
          entity_id: string
          operation: string
          transaction_id: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          entity_id: string
          operation: string
          transaction_id: number
          workspace_id: string
        }
        Update: {
          entity_id?: string
          operation?: string
          transaction_id?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shop_history_operations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      size_references: {
        Row: {
          archived: boolean
          content: NonNullable<Json>
          created_at: string
          id: number
          label_brand_id: number | null
          published_content: Json | null
          version: number
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          content: NonNullable<Json>
          created_at?: string
          id?: never
          label_brand_id?: number | null
          published_content?: Json | null
          version?: number
        }
        Update: {
          archived?: boolean
          content?: NonNullable<Json>
          created_at?: string
          id?: never
          label_brand_id?: number | null
          published_content?: Json | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "size_references_label_brand_id_fkey"
            columns: ["label_brand_id"]
            isOneToOne: false
            referencedRelation: "label_brands"
            referencedColumns: ["id"]
          },
        ]
      }
      sniper_favorites: {
        Row: {
          external_id: string
          id: string
          removed_at: string | null
          saved_at: string
          snapshot: Json | null
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          external_id: string
          id?: string
          removed_at?: string | null
          saved_at?: string
          snapshot?: Json | null
          user_id: string
          workspace_id: string
        }
        Update: {
          external_id?: string
          id?: string
          removed_at?: string | null
          saved_at?: string
          snapshot?: Json | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sniper_favorites_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      sniper_feed_settings: {
        Row: {
          category_poll_interval_seconds: number
          id: number
          max_category_sources: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          category_poll_interval_seconds?: number
          id?: number
          max_category_sources?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          category_poll_interval_seconds?: number
          id?: number
          max_category_sources?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      sniper_listings: {
        Row: {
          brand: string | null
          catalog_id: number | null
          catalog_source_query_id: string | null
          condition: string | null
          country_code: string | null
          currency: string
          description: string | null
          discovered_by_query_id: string | null
          external_id: string
          first_seen_at: string
          id: string
          image_urls: string[]
          is_hidden: boolean
          is_initial_stock: boolean
          item_price: number
          item_updated_at: string | null
          marketplace: string
          photo_uploaded_at: string | null
          seller_avatar_url: string | null
          seller_name: string | null
          seller_rating: number | null
          seller_review_count: number | null
          size: string | null
          title: string
          total_price: number
          url: string
        }
        ComputedFields: never
        Insert: {
          brand?: string | null
          catalog_id?: number | null
          catalog_source_query_id?: string | null
          condition?: string | null
          country_code?: string | null
          currency?: string
          description?: string | null
          discovered_by_query_id?: string | null
          external_id: string
          first_seen_at?: string
          id?: string
          image_urls?: string[]
          is_hidden?: boolean
          is_initial_stock?: boolean
          item_price: number
          item_updated_at?: string | null
          marketplace?: string
          photo_uploaded_at?: string | null
          seller_avatar_url?: string | null
          seller_name?: string | null
          seller_rating?: number | null
          seller_review_count?: number | null
          size?: string | null
          title: string
          total_price: number
          url: string
        }
        Update: {
          brand?: string | null
          catalog_id?: number | null
          catalog_source_query_id?: string | null
          condition?: string | null
          country_code?: string | null
          currency?: string
          description?: string | null
          discovered_by_query_id?: string | null
          external_id?: string
          first_seen_at?: string
          id?: string
          image_urls?: string[]
          is_hidden?: boolean
          is_initial_stock?: boolean
          item_price?: number
          item_updated_at?: string | null
          marketplace?: string
          photo_uploaded_at?: string | null
          seller_avatar_url?: string | null
          seller_name?: string | null
          seller_rating?: number | null
          seller_review_count?: number | null
          size?: string | null
          title?: string
          total_price?: number
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "sniper_listings_catalog_source_query_id_fkey"
            columns: ["catalog_source_query_id"]
            isOneToOne: false
            referencedRelation: "sniper_active_feed_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sniper_listings_catalog_source_query_id_fkey"
            columns: ["catalog_source_query_id"]
            isOneToOne: false
            referencedRelation: "sniper_queries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sniper_listings_discovered_by_query_id_fkey"
            columns: ["discovered_by_query_id"]
            isOneToOne: false
            referencedRelation: "sniper_active_feed_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sniper_listings_discovered_by_query_id_fkey"
            columns: ["discovered_by_query_id"]
            isOneToOne: false
            referencedRelation: "sniper_queries"
            referencedColumns: ["id"]
          },
        ]
      }
      sniper_origin_state: {
        Row: {
          blocked_until: string | null
          origin: string
          probe_in_flight: boolean
          reason: string | null
          state: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          blocked_until?: string | null
          origin: string
          probe_in_flight?: boolean
          reason?: string | null
          state?: string
          updated_at?: string
        }
        Update: {
          blocked_until?: string | null
          origin?: string
          probe_in_flight?: boolean
          reason?: string | null
          state?: string
          updated_at?: string
        }
        Relationships: []
      }
      sniper_queries: {
        Row: {
          brand_id: number | null
          brand_ids: number[]
          brand_names: string[]
          catalog_id: number | null
          consecutive_failures: number
          coverage_checked_at: string | null
          coverage_status: string
          created_at: string
          deleted_at: string | null
          excluded_title_keywords: string[]
          filter_format_version: number
          filter_revision: number
          id: string
          is_active: boolean
          is_seeded: boolean
          is_standard: boolean
          keyword_mode: string
          last_attempt_at: string | null
          last_error_at: string | null
          last_error_kind: string | null
          last_error_message: string | null
          last_polled_at: string | null
          last_request_duration_ms: number | null
          last_source_external_ids: string[]
          last_status: string
          last_success_at: string | null
          marketplace: string
          newest_external_id: number | null
          next_attempt_at: string | null
          notes: string | null
          poll_interval_ms: number
          price_from: number | null
          price_to: number | null
          query_key: string
          request_cursor: number
          reset_baseline_external_id: string | null
          results_reset_at: string | null
          run_state: string
          search_text: string | null
          seeded_requests: number[]
          shared_filter_count: number
          title: string
          title_keywords: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brand_id?: number | null
          brand_ids?: number[]
          brand_names?: string[]
          catalog_id?: number | null
          consecutive_failures?: number
          coverage_checked_at?: string | null
          coverage_status?: string
          created_at?: string
          deleted_at?: string | null
          excluded_title_keywords?: string[]
          filter_format_version?: number
          filter_revision?: number
          id?: string
          is_active?: boolean
          is_seeded?: boolean
          is_standard?: boolean
          keyword_mode?: string
          last_attempt_at?: string | null
          last_error_at?: string | null
          last_error_kind?: string | null
          last_error_message?: string | null
          last_polled_at?: string | null
          last_request_duration_ms?: number | null
          last_source_external_ids?: string[]
          last_status?: string
          last_success_at?: string | null
          marketplace?: string
          newest_external_id?: number | null
          next_attempt_at?: string | null
          notes?: string | null
          poll_interval_ms?: number
          price_from?: number | null
          price_to?: number | null
          query_key: string
          request_cursor?: number
          reset_baseline_external_id?: string | null
          results_reset_at?: string | null
          run_state?: string
          search_text?: string | null
          seeded_requests?: number[]
          shared_filter_count?: number
          title?: string
          title_keywords?: string[]
          updated_at?: string
        }
        Update: {
          brand_id?: number | null
          brand_ids?: number[]
          brand_names?: string[]
          catalog_id?: number | null
          consecutive_failures?: number
          coverage_checked_at?: string | null
          coverage_status?: string
          created_at?: string
          deleted_at?: string | null
          excluded_title_keywords?: string[]
          filter_format_version?: number
          filter_revision?: number
          id?: string
          is_active?: boolean
          is_seeded?: boolean
          is_standard?: boolean
          keyword_mode?: string
          last_attempt_at?: string | null
          last_error_at?: string | null
          last_error_kind?: string | null
          last_error_message?: string | null
          last_polled_at?: string | null
          last_request_duration_ms?: number | null
          last_source_external_ids?: string[]
          last_status?: string
          last_success_at?: string | null
          marketplace?: string
          newest_external_id?: number | null
          next_attempt_at?: string | null
          notes?: string | null
          poll_interval_ms?: number
          price_from?: number | null
          price_to?: number | null
          query_key?: string
          request_cursor?: number
          reset_baseline_external_id?: string | null
          results_reset_at?: string | null
          run_state?: string
          search_text?: string | null
          seeded_requests?: number[]
          shared_filter_count?: number
          title?: string
          title_keywords?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      sniper_query_matches: {
        Row: {
          filter_revision: number
          first_matched_at: string
          id: number
          is_seed: boolean
          listing_id: string
          query_id: string
        }
        ComputedFields: never
        Insert: {
          filter_revision: number
          first_matched_at?: string
          id?: never
          is_seed: boolean
          listing_id: string
          query_id: string
        }
        Update: {
          filter_revision?: number
          first_matched_at?: string
          id?: never
          is_seed?: boolean
          listing_id?: string
          query_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sniper_query_matches_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "sniper_listings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sniper_query_matches_query_id_fkey"
            columns: ["query_id"]
            isOneToOne: false
            referencedRelation: "sniper_active_feed_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sniper_query_matches_query_id_fkey"
            columns: ["query_id"]
            isOneToOne: false
            referencedRelation: "sniper_queries"
            referencedColumns: ["id"]
          },
        ]
      }
      sniper_recent_listing_keys: {
        Row: {
          external_id: string
          first_seen_at: string
          marketplace: string
        }
        ComputedFields: never
        Insert: {
          external_id: string
          first_seen_at: string
          marketplace: string
        }
        Update: {
          external_id?: string
          first_seen_at?: string
          marketplace?: string
        }
        Relationships: []
      }
      sniper_runtime_status: {
        Row: {
          id: number
          last_cycle_error: string | null
          rejected_last_minute: number
          reported_at: string
          request_budget: number
          requests_last_minute: number
          search_filter_reported_at: string | null
          search_filter_version: number
          vinted_connected_since: string | null
          vinted_last_success_at: string | null
          vinted_rate_limited_until: string | null
        }
        ComputedFields: never
        Insert: {
          id: number
          last_cycle_error?: string | null
          rejected_last_minute: number
          reported_at: string
          request_budget: number
          requests_last_minute: number
          search_filter_reported_at?: string | null
          search_filter_version?: number
          vinted_connected_since?: string | null
          vinted_last_success_at?: string | null
          vinted_rate_limited_until?: string | null
        }
        Update: {
          id?: number
          last_cycle_error?: string | null
          rejected_last_minute?: number
          reported_at?: string
          request_budget?: number
          requests_last_minute?: number
          search_filter_reported_at?: string | null
          search_filter_version?: number
          vinted_connected_since?: string | null
          vinted_last_success_at?: string | null
          vinted_rate_limited_until?: string | null
        }
        Relationships: []
      }
      sniper_watchlists: {
        Row: {
          audience: string | null
          brand: string | null
          brand_id: number | null
          catalog_id: number | null
          condition: string | null
          created_at: string
          id: string
          is_active: boolean
          legacy_brand_id: number | null
          price_from: number | null
          price_to: number | null
          search_text: string | null
          sizes: string[]
          started_at: string | null
          title: string
          user_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          audience?: string | null
          brand?: string | null
          brand_id?: number | null
          catalog_id?: number | null
          condition?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          legacy_brand_id?: number | null
          price_from?: number | null
          price_to?: number | null
          search_text?: string | null
          sizes?: string[]
          started_at?: string | null
          title: string
          user_id?: string | null
          workspace_id: string
        }
        Update: {
          audience?: string | null
          brand?: string | null
          brand_id?: number | null
          catalog_id?: number | null
          condition?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          legacy_brand_id?: number | null
          price_from?: number | null
          price_to?: number | null
          search_text?: string | null
          sizes?: string[]
          started_at?: string | null
          title?: string
          user_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sniper_watchlists_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      sources: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          is_default: boolean
          name: string
          type: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          name: string
          type?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          name?: string
          type?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sources_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_lots: {
        Row: {
          catalog_product_id: string
          created_at: string
          id: string
          purchase_id: string
          purchase_line_id: string
          received_at: string
          received_quantity: number
          remaining_quantity: number
          remaining_tax_unit_costs: number[] | null
          remaining_unit_costs: number[] | null
          unit_cost: number | null
          unit_tax_purchase_cost: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          catalog_product_id: string
          created_at?: string
          id?: string
          purchase_id: string
          purchase_line_id: string
          received_at?: string
          received_quantity: number
          remaining_quantity: number
          remaining_tax_unit_costs?: number[] | null
          remaining_unit_costs?: number[] | null
          unit_cost?: number | null
          unit_tax_purchase_cost?: number | null
          workspace_id: string
        }
        Update: {
          catalog_product_id?: string
          created_at?: string
          id?: string
          purchase_id?: string
          purchase_line_id?: string
          received_at?: string
          received_quantity?: number
          remaining_quantity?: number
          remaining_tax_unit_costs?: number[] | null
          remaining_unit_costs?: number[] | null
          unit_cost?: number | null
          unit_tax_purchase_cost?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_lots_catalog_product_id_fkey"
            columns: ["catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_lots_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_lots_purchase_line_id_fkey"
            columns: ["purchase_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_lots_workspace_catalog_product_fkey"
            columns: ["workspace_id", "catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "stock_lots_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_lots_workspace_purchase_fkey"
            columns: ["workspace_id", "purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "stock_lots_workspace_purchase_line_fkey"
            columns: ["workspace_id", "purchase_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_lines"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          created_at: string
          direction: string
          ebay_sale_draft_id: string | null
          id: string
          quantity: number
          reason: string
          removed_cost: number | null
          sale_line_id: string | null
          stock_lot_id: string
          stock_removal_id: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          direction: string
          ebay_sale_draft_id?: string | null
          id?: string
          quantity: number
          reason: string
          removed_cost?: number | null
          sale_line_id?: string | null
          stock_lot_id: string
          stock_removal_id?: number | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          direction?: string
          ebay_sale_draft_id?: string | null
          id?: string
          quantity?: number
          reason?: string
          removed_cost?: number | null
          sale_line_id?: string | null
          stock_lot_id?: string
          stock_removal_id?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_ebay_draft_fk"
            columns: ["workspace_id", "ebay_sale_draft_id"]
            isOneToOne: false
            referencedRelation: "ebay_sale_drafts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "stock_movements_removal_workspace_fkey"
            columns: ["workspace_id", "stock_removal_id"]
            isOneToOne: false
            referencedRelation: "stock_removals"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "stock_movements_sale_line_id_fkey"
            columns: ["sale_line_id"]
            isOneToOne: false
            referencedRelation: "sale_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_stock_lot_id_fkey"
            columns: ["stock_lot_id"]
            isOneToOne: false
            referencedRelation: "stock_lots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_workspace_sale_line_fkey"
            columns: ["workspace_id", "sale_line_id"]
            isOneToOne: false
            referencedRelation: "sale_lines"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "stock_movements_workspace_stock_lot_fkey"
            columns: ["workspace_id", "stock_lot_id"]
            isOneToOne: false
            referencedRelation: "stock_lots"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      stock_removals: {
        Row: {
          actor_id: string
          article_id: string
          article_kind: string
          created_at: string
          id: number
          notes: string | null
          quantity: number
          reason: string
          request_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          article_id: string
          article_kind: string
          created_at?: string
          id?: never
          notes?: string | null
          quantity: number
          reason: string
          request_id: string
          workspace_id: string
        }
        Update: {
          actor_id?: string
          article_id?: string
          article_kind?: string
          created_at?: string
          id?: never
          notes?: string | null
          quantity?: number
          reason?: string
          request_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_removals_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      store_order_items: {
        Row: {
          catalog_product_id: string | null
          id: string
          inventory_item_id: string | null
          item_title: string
          price: number
          quantity: number
          store_order_id: string
        }
        ComputedFields: never
        Insert: {
          catalog_product_id?: string | null
          id?: string
          inventory_item_id?: string | null
          item_title: string
          price?: number
          quantity?: number
          store_order_id: string
        }
        Update: {
          catalog_product_id?: string | null
          id?: string
          inventory_item_id?: string | null
          item_title?: string
          price?: number
          quantity?: number
          store_order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_order_items_catalog_product_id_fkey"
            columns: ["catalog_product_id"]
            isOneToOne: false
            referencedRelation: "catalog_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_order_items_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_item_sale_states"
            referencedColumns: ["inventory_item_id"]
          },
          {
            foreignKeyName: "store_order_items_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_order_items_store_order_id_fkey"
            columns: ["store_order_id"]
            isOneToOne: false
            referencedRelation: "store_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      store_orders: {
        Row: {
          created_at: string
          customer: NonNullable<Json>
          id: string
          order_number: string
          payment_id: string | null
          payment_method: string
          payment_status: string
          shipping_cost: number
          status: string
          subtotal: number
          total: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer?: NonNullable<Json>
          id?: string
          order_number: string
          payment_id?: string | null
          payment_method?: string
          payment_status?: string
          shipping_cost?: number
          status?: string
          subtotal?: number
          total?: number
          workspace_id: string
        }
        Update: {
          created_at?: string
          customer?: NonNullable<Json>
          id?: string
          order_number?: string
          payment_id?: string | null
          payment_method?: string
          payment_status?: string
          shipping_cost?: number
          status?: string
          subtotal?: number
          total?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_orders_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      store_settings: {
        Row: {
          banner_url: string | null
          created_at: string
          currency: string
          free_shipping_threshold: number
          id: string
          imprint: NonNullable<Json>
          notice_text: string | null
          payments: NonNullable<Json>
          shipping_flat_rate: number
          store_name: string
          tagline: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          banner_url?: string | null
          created_at?: string
          currency?: string
          free_shipping_threshold?: number
          id?: string
          imprint?: NonNullable<Json>
          notice_text?: string | null
          payments?: NonNullable<Json>
          shipping_flat_rate?: number
          store_name?: string
          tagline?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          banner_url?: string | null
          created_at?: string
          currency?: string
          free_shipping_threshold?: number
          id?: string
          imprint?: NonNullable<Json>
          notice_text?: string | null
          payments?: NonNullable<Json>
          shipping_flat_rate?: number
          store_name?: string
          tagline?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "store_settings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_cancellations: {
        Row: {
          contract_details: string
          email: string
          full_name: string | null
          id: number
          kind: string
          next_mail_attempt_at: string
          operator_notified_at: string | null
          reason: string
          receipt_sent_at: string | null
          received_at: string
          request_id: string
          requested_end: string | null
        }
        ComputedFields: never
        Insert: {
          contract_details?: string
          email: string
          full_name?: string | null
          id?: never
          kind: string
          next_mail_attempt_at?: string
          operator_notified_at?: string | null
          reason?: string
          receipt_sent_at?: string | null
          received_at?: string
          request_id: string
          requested_end?: string | null
        }
        Update: {
          contract_details?: string
          email?: string
          full_name?: string | null
          id?: never
          kind?: string
          next_mail_attempt_at?: string
          operator_notified_at?: string | null
          reason?: string
          receipt_sent_at?: string | null
          received_at?: string
          request_id?: string
          requested_end?: string | null
        }
        Relationships: []
      }
      subscription_withdrawals: {
        Row: {
          contract_details: string
          email: string
          full_name: string
          id: number
          next_mail_attempt_at: string
          operator_notified_at: string | null
          receipt_sent_at: string | null
          received_at: string
          request_id: string
        }
        ComputedFields: never
        Insert: {
          contract_details?: string
          email: string
          full_name: string
          id?: never
          next_mail_attempt_at?: string
          operator_notified_at?: string | null
          receipt_sent_at?: string | null
          received_at?: string
          request_id: string
        }
        Update: {
          contract_details?: string
          email?: string
          full_name?: string
          id?: never
          next_mail_attempt_at?: string
          operator_notified_at?: string | null
          receipt_sent_at?: string | null
          received_at?: string
          request_id?: string
        }
        Relationships: []
      }
      suppliers: {
        Row: {
          address_extra: string | null
          city: string | null
          contact_info: string | null
          contact_person: string | null
          country: string | null
          country_code: string | null
          created_at: string
          email: string | null
          id: string
          is_active: boolean
          name: string
          notes: string | null
          phone: string | null
          postal_code: string | null
          profile_url: string | null
          seller_type: string | null
          street: string | null
          website: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          address_extra?: string | null
          city?: string | null
          contact_info?: string | null
          contact_person?: string | null
          country?: string | null
          country_code?: string | null
          created_at?: string
          email?: string | null
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          phone?: string | null
          postal_code?: string | null
          profile_url?: string | null
          seller_type?: string | null
          street?: string | null
          website?: string | null
          workspace_id: string
        }
        Update: {
          address_extra?: string | null
          city?: string | null
          contact_info?: string | null
          contact_person?: string | null
          country?: string | null
          country_code?: string | null
          created_at?: string
          email?: string | null
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          phone?: string | null
          postal_code?: string | null
          profile_url?: string | null
          seller_type?: string | null
          street?: string | null
          website?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "suppliers_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      support_faqs: {
        Row: {
          answer: string
          category: string
          id: number
          position: number
          question: string
        }
        ComputedFields: never
        Insert: {
          answer: string
          category: string
          id?: never
          position?: number
          question: string
        }
        Update: {
          answer?: string
          category?: string
          id?: never
          position?: number
          question?: string
        }
        Relationships: []
      }
      support_images: {
        Row: {
          content: string
          created_at: string
          expired_at: string | null
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          expired_at?: string | null
          id?: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          expired_at?: string | null
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      support_messages: {
        Row: {
          body: string
          created_at: string
          id: number
          image_id: string | null
          request_id: string
          sender_id: string | null
          staff: boolean
          ticket_id: number
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          id?: never
          image_id?: string | null
          request_id: string
          sender_id?: string | null
          staff: boolean
          ticket_id: number
        }
        Update: {
          body?: string
          created_at?: string
          id?: never
          image_id?: string | null
          request_id?: string
          sender_id?: string | null
          staff?: boolean
          ticket_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "support_messages_image_id_fkey"
            columns: ["image_id"]
            isOneToOne: true
            referencedRelation: "support_images"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_messages_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      support_tickets: {
        Row: {
          assigned_id: string | null
          category: string
          id: number
          reminded_at: string | null
          status: string
          title: string
          updated_at: string
          user_id: string
          waiting_since: string | null
          privacy_ticket_held: boolean | null
        }
        ComputedFields: "privacy_ticket_held"
        Insert: {
          assigned_id?: string | null
          category: string
          id?: never
          reminded_at?: string | null
          status?: string
          title: string
          updated_at?: string
          user_id: string
          waiting_since?: string | null
        }
        Update: {
          assigned_id?: string | null
          category?: string
          id?: never
          reminded_at?: string | null
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
          waiting_since?: string | null
        }
        Relationships: []
      }
      tax_advisor_configs: {
        Row: {
          advisor_email: string | null
          auto_send_on_first_of_month: boolean
          client_number: string | null
          consultant_number: string | null
          created_at: string
          firm_name: string | null
          id: string
          include_datev_booking_stack: boolean
          include_diff_tax_journal: boolean
          include_pdf_report: boolean
          skr_standard: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          advisor_email?: string | null
          auto_send_on_first_of_month?: boolean
          client_number?: string | null
          consultant_number?: string | null
          created_at?: string
          firm_name?: string | null
          id?: string
          include_datev_booking_stack?: boolean
          include_diff_tax_journal?: boolean
          include_pdf_report?: boolean
          skr_standard?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          advisor_email?: string | null
          auto_send_on_first_of_month?: boolean
          client_number?: string | null
          consultant_number?: string | null
          created_at?: string
          firm_name?: string | null
          id?: string
          include_datev_booking_stack?: boolean
          include_diff_tax_journal?: boolean
          include_pdf_report?: boolean
          skr_standard?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tax_advisor_configs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      team_commission_rates: {
        Row: {
          id: number
          member_id: string
          member_name: string
          rate_bps: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          member_id: string
          member_name: string
          rate_bps?: number
          workspace_id: string
        }
        Update: {
          id?: never
          member_id?: string
          member_name?: string
          rate_bps?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_commission_rates_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      team_invitations: {
        Row: {
          accepted_at: string | null
          accepted_user_id: string | null
          created_at: string
          declined_at: string | null
          email: string | null
          expires_at: string
          id: number
          invited_by: string | null
          invited_user_id: string | null
          revoked_at: string | null
          role: string
          team_role_id: number | null
          token_hash: string | null
          workspace_id: string
          check_team_invitation_capacity: undefined | null
        }
        ComputedFields: "check_team_invitation_capacity"
        Insert: {
          accepted_at?: string | null
          accepted_user_id?: string | null
          created_at?: string
          declined_at?: string | null
          email?: string | null
          expires_at: string
          id?: never
          invited_by?: string | null
          invited_user_id?: string | null
          revoked_at?: string | null
          role: string
          team_role_id?: number | null
          token_hash?: string | null
          workspace_id: string
        }
        Update: {
          accepted_at?: string | null
          accepted_user_id?: string | null
          created_at?: string
          declined_at?: string | null
          email?: string | null
          expires_at?: string
          id?: never
          invited_by?: string | null
          invited_user_id?: string | null
          revoked_at?: string | null
          role?: string
          team_role_id?: number | null
          token_hash?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invitation_team_role"
            columns: ["workspace_id", "team_role_id"]
            isOneToOne: false
            referencedRelation: "team_roles"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "team_invitations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      team_notification_preferences: {
        Row: {
          id: number
          member_id: string
          muted: string[]
        }
        ComputedFields: never
        Insert: {
          id?: never
          member_id: string
          muted?: string[]
        }
        Update: {
          id?: never
          member_id?: string
          muted?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "team_notification_preferences_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: true
            referencedRelation: "workspace_members"
            referencedColumns: ["id"]
          },
        ]
      }
      team_notifications: {
        Row: {
          category: string
          created_at: string
          event_key: string
          id: number
          marketplace: string
          member_id: string
          read: boolean
          title: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          event_key: string
          id?: never
          marketplace: string
          member_id: string
          read?: boolean
          title: string
        }
        Update: {
          category?: string
          created_at?: string
          event_key?: string
          id?: never
          marketplace?: string
          member_id?: string
          read?: boolean
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_notifications_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "workspace_members"
            referencedColumns: ["id"]
          },
        ]
      }
      team_payouts: {
        Row: {
          amount_cents: number
          id: number
          member_id: string
          paid_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          id?: never
          member_id: string
          paid_at?: string
          workspace_id: string
        }
        Update: {
          amount_cents?: number
          id?: never
          member_id?: string
          paid_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_payouts_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "team_commission_rates"
            referencedColumns: ["workspace_id", "member_id"]
          },
        ]
      }
      team_publications: {
        Row: {
          id: number
          inventory_id: string | null
          listing_id: string
          marketplace: string
          member_id: string
          rate_bps: number
          seller_id: string
          verified_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          inventory_id?: string | null
          listing_id: string
          marketplace: string
          member_id: string
          rate_bps: number
          seller_id: string
          verified_at: string
          workspace_id: string
        }
        Update: {
          id?: never
          inventory_id?: string | null
          listing_id?: string
          marketplace?: string
          member_id?: string
          rate_bps?: number
          seller_id?: string
          verified_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_publications_workspace_id_member_id_fkey"
            columns: ["workspace_id", "member_id"]
            isOneToOne: false
            referencedRelation: "team_commission_rates"
            referencedColumns: ["workspace_id", "member_id"]
          },
        ]
      }
      team_roles: {
        Row: {
          id: number
          name: string
          permissions: string[]
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          name: string
          permissions: string[]
          workspace_id: string
        }
        Update: {
          id?: never
          name?: string
          permissions?: string[]
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_roles_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      team_sale_credits: {
        Row: {
          commission_cents: number
          id: number
          inventory_id: string | null
          publication_id: number
          quantity: number
          reversed_at: string | null
          sale_cents: number
          sale_id: string | null
          sold_at: string
          transaction_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          commission_cents: number
          id?: never
          inventory_id?: string | null
          publication_id: number
          quantity?: number
          reversed_at?: string | null
          sale_cents: number
          sale_id?: string | null
          sold_at?: string
          transaction_id: string
          workspace_id: string
        }
        Update: {
          commission_cents?: number
          id?: never
          inventory_id?: string | null
          publication_id?: number
          quantity?: number
          reversed_at?: string | null
          sale_cents?: number
          sale_id?: string | null
          sold_at?: string
          transaction_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_sale_credits_workspace_id_publication_id_fkey"
            columns: ["workspace_id", "publication_id"]
            isOneToOne: false
            referencedRelation: "team_publications"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      vinted_account_phone_entries: {
        Row: {
          connection_id: string
          encrypted_phone_number: string
          id: number
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          encrypted_phone_number: string
          id?: never
          user_id?: string
          workspace_id: string
        }
        Update: {
          connection_id?: string
          encrypted_phone_number?: string
          id?: never
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_account_phone_entries_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "vinted_account_phone_entries_workspace_id_user_id_fkey"
            columns: ["workspace_id", "user_id"]
            isOneToOne: false
            referencedRelation: "workspace_members"
            referencedColumns: ["workspace_id", "user_id"]
          },
        ]
      }
      vinted_categories: {
        Row: {
          id: number
          is_leaf: boolean
          parent_id: number | null
          path: string
          slug: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id: number
          is_leaf?: boolean
          parent_id?: number | null
          path: string
          slug: string
          title: string
          updated_at?: string
        }
        Update: {
          id?: number
          is_leaf?: boolean
          parent_id?: number | null
          path?: string
          slug?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "vinted_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_category_field_snapshots: {
        Row: {
          category_id: number
          connection_id: string
          external_account_id: string
          fields: NonNullable<Json>
          observed_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          category_id: number
          connection_id: string
          external_account_id: string
          fields: NonNullable<Json>
          observed_at: string
          workspace_id: string
        }
        Update: {
          category_id?: number
          connection_id?: string
          external_account_id?: string
          fields?: NonNullable<Json>
          observed_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_category_field_snapshots_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      vinted_category_syncs: {
        Row: {
          category_count: number
          category_count_high_water: number
          id: number
          last_attempt_at: string | null
          last_error: string | null
          refreshed_at: string | null
          requested_at: string | null
        }
        ComputedFields: never
        Insert: {
          category_count?: number
          category_count_high_water?: number
          id?: number
          last_attempt_at?: string | null
          last_error?: string | null
          refreshed_at?: string | null
          requested_at?: string | null
        }
        Update: {
          category_count?: number
          category_count_high_water?: number
          id?: number
          last_attempt_at?: string | null
          last_error?: string | null
          refreshed_at?: string | null
          requested_at?: string | null
        }
        Relationships: []
      }
      vinted_dsa_days: {
        Row: {
          archive_id: number
          automated: number
          automated_bans: number
          bans: number
          day: string
          id: number
          partial: number
          products: number
          top_category: string
          top_count: number
          total: number
          unautomated: number
        }
        ComputedFields: never
        Insert: {
          archive_id: number
          automated: number
          automated_bans: number
          bans: number
          day: string
          id?: never
          partial: number
          products: number
          top_category: string
          top_count: number
          total: number
          unautomated: number
        }
        Update: {
          archive_id?: number
          automated?: number
          automated_bans?: number
          bans?: number
          day?: string
          id?: never
          partial?: number
          products?: number
          top_category?: string
          top_count?: number
          total?: number
          unautomated?: number
        }
        Relationships: []
      }
      vinted_listing_catalog_refreshes: {
        Row: {
          id: number
          requested_at: string
          requested_by: string | null
        }
        ComputedFields: never
        Insert: {
          id?: number
          requested_at: string
          requested_by?: string | null
        }
        Update: {
          id?: number
          requested_at?: string
          requested_by?: string | null
        }
        Relationships: []
      }
      vinted_listing_brands: {
        Row: {
          id: number
          is_hvf: boolean
          observed_at: string
          title: string
        }
        ComputedFields: never
        Insert: {
          id: number
          is_hvf: boolean
          observed_at: string
          title: string
        }
        Update: {
          id?: number
          is_hvf?: boolean
          observed_at?: string
          title?: string
        }
        Relationships: []
      }
      vinted_listing_categories: {
        Row: {
          fields_observed_at: string | null
          full_title: string
          id: number
          is_leaf: boolean
          parent_id: number | null
          path: string
          position: number
          restricted_to_status_id: number | null
          title: string
          tree_observed_at: string
        }
        ComputedFields: never
        Insert: {
          fields_observed_at?: string | null
          full_title: string
          id: number
          is_leaf: boolean
          parent_id?: number | null
          path: string
          position: number
          restricted_to_status_id?: number | null
          title: string
          tree_observed_at: string
        }
        Update: {
          fields_observed_at?: string | null
          full_title?: string
          id?: number
          is_leaf?: boolean
          parent_id?: number | null
          path?: string
          position?: number
          restricted_to_status_id?: number | null
          title?: string
          tree_observed_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_listing_categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "vinted_listing_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_listing_category_fields: {
        Row: {
          category_id: number
          display_type: string | null
          field_code: string
          option_ids: number[] | null
          position: number
          recommended_option_id: number | null
          required: boolean | null
          selection_limit: number | null
          selection_type: string | null
          title: string | null
        }
        ComputedFields: never
        Insert: {
          category_id: number
          display_type?: string | null
          field_code: string
          option_ids?: number[] | null
          position: number
          recommended_option_id?: number | null
          required?: boolean | null
          selection_limit?: number | null
          selection_type?: string | null
          title?: string | null
        }
        Update: {
          category_id?: number
          display_type?: string | null
          field_code?: string
          option_ids?: number[] | null
          position?: number
          recommended_option_id?: number | null
          required?: boolean | null
          selection_limit?: number | null
          selection_type?: string | null
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vinted_listing_category_fields_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "vinted_listing_categories"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_listing_category_redirects: {
        Row: {
          category_path: string[]
          old_id: number
          removed_at: string
          restricted_to_status_id: number | null
          target_id: number | null
          was_leaf: boolean
          was_unique: boolean
        }
        ComputedFields: never
        Insert: {
          category_path: string[]
          old_id: number
          removed_at: string
          restricted_to_status_id?: number | null
          target_id?: number | null
          was_leaf: boolean
          was_unique: boolean
        }
        Update: {
          category_path?: string[]
          old_id?: number
          removed_at?: string
          restricted_to_status_id?: number | null
          target_id?: number | null
          was_leaf?: boolean
          was_unique?: boolean
        }
        Relationships: []
      }
      vinted_listing_category_size_groups: {
        Row: {
          category_id: number
          position: number
          size_group_id: number
        }
        ComputedFields: never
        Insert: {
          category_id: number
          position: number
          size_group_id: number
        }
        Update: {
          category_id?: number
          position?: number
          size_group_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "vinted_listing_category_size_groups_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "vinted_listing_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vinted_listing_category_size_groups_size_group_id_fkey"
            columns: ["size_group_id"]
            isOneToOne: false
            referencedRelation: "vinted_listing_size_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_listing_options: {
        Row: {
          color_code: string | null
          field_code: string
          hex: string | null
          id: number
          position: number
          title: string
        }
        ComputedFields: never
        Insert: {
          color_code?: string | null
          field_code: string
          hex?: string | null
          id: number
          position: number
          title: string
        }
        Update: {
          color_code?: string | null
          field_code?: string
          hex?: string | null
          id?: number
          position?: number
          title?: string
        }
        Relationships: []
      }
      vinted_listing_size_groups: {
        Row: {
          id: number
          title: string
        }
        ComputedFields: never
        Insert: {
          id: number
          title: string
        }
        Update: {
          id?: number
          title?: string
        }
        Relationships: []
      }
      vinted_listing_sizes: {
        Row: {
          id: number
          position: number
          size_group_id: number
          title: string
        }
        ComputedFields: never
        Insert: {
          id: number
          position: number
          size_group_id: number
          title: string
        }
        Update: {
          id?: number
          position?: number
          size_group_id?: number
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_listing_sizes_size_group_id_fkey"
            columns: ["size_group_id"]
            isOneToOne: false
            referencedRelation: "vinted_listing_size_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_media_folders: {
        Row: {
          created_at: string
          created_by: string
          id: string
          kind: string
          name: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string
          id?: string
          kind?: string
          name: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          kind?: string
          name?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_media_folders_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_media_library: {
        Row: {
          byte_size: number
          created_at: string
          created_by: string
          folder_id: string | null
          height: number | null
          id: string
          label: string
          mime_type: string
          source: string
          storage_path: string
          width: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          byte_size: number
          created_at?: string
          created_by?: string
          folder_id?: string | null
          height?: number | null
          id?: string
          label?: string
          mime_type: string
          source: string
          storage_path: string
          width?: number | null
          workspace_id: string
        }
        Update: {
          byte_size?: number
          created_at?: string
          created_by?: string
          folder_id?: string | null
          height?: number | null
          id?: string
          label?: string
          mime_type?: string
          source?: string
          storage_path?: string
          width?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_media_library_folder_fkey"
            columns: ["workspace_id", "folder_id"]
            isOneToOne: false
            referencedRelation: "vinted_media_folders"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "vinted_media_library_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_monitor_votes: {
        Row: {
          category: string
          id: number
          user_id: string
          voted_at: string
        }
        ComputedFields: never
        Insert: {
          category: string
          id?: never
          user_id: string
          voted_at?: string
        }
        Update: {
          category?: string
          id?: never
          user_id?: string
          voted_at?: string
        }
        Relationships: []
      }
      vinted_photo_background_masks: {
        Row: {
          byte_size: number | null
          created_at: string
          error_code: string | null
          estimated_cost_usd: number | null
          finished_at: string | null
          id: string
          input_hash: string
          model: string
          provider: string
          status: string
          storage_path: string | null
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          byte_size?: number | null
          created_at?: string
          error_code?: string | null
          estimated_cost_usd?: number | null
          finished_at?: string | null
          id?: string
          input_hash: string
          model: string
          provider: string
          status?: string
          storage_path?: string | null
          user_id: string
          workspace_id: string
        }
        Update: {
          byte_size?: number | null
          created_at?: string
          error_code?: string | null
          estimated_cost_usd?: number | null
          finished_at?: string | null
          id?: string
          input_hash?: string
          model?: string
          provider?: string
          status?: string
          storage_path?: string | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_photo_background_masks_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_photo_background_templates: {
        Row: {
          created_at: string
          description: string
          id: number
          name: string
          pattern: string
          style: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string
          id?: never
          name: string
          pattern?: string
          style: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          description?: string
          id?: never
          name?: string
          pattern?: string
          style?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_photo_background_templates_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_request_runs: {
        Row: {
          account_label: string
          cpu_ms: number | null
          detail: NonNullable<Json>
          duration_ms: number | null
          id: number
          memory_bytes: number | null
          method: string
          requests: NonNullable<Json>
          result: string
          run_key: string
          server_cores: number | null
          started_at: string
        }
        ComputedFields: never
        Insert: {
          account_label: string
          cpu_ms?: number | null
          detail?: NonNullable<Json>
          duration_ms?: number | null
          id?: never
          memory_bytes?: number | null
          method: string
          requests?: NonNullable<Json>
          result: string
          run_key: string
          server_cores?: number | null
          started_at: string
        }
        Update: {
          account_label?: string
          cpu_ms?: number | null
          detail?: NonNullable<Json>
          duration_ms?: number | null
          id?: never
          memory_bytes?: number | null
          method?: string
          requests?: NonNullable<Json>
          result?: string
          run_key?: string
          server_cores?: number | null
          started_at?: string
        }
        Relationships: []
      }
      vinted_sale_draft_sources: {
        Row: {
          amount: number | null
          booked_at: string | null
          booking_key: string
          currency: string | null
          id: string
          is_bundle: boolean
          item_count: number | null
          sale_state: string
          seller_account_id: string
          title: string
          transaction_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          booked_at?: string | null
          booking_key?: string
          currency?: string | null
          id?: string
          is_bundle: boolean
          item_count?: number | null
          sale_state: string
          seller_account_id: string
          title: string
          transaction_id: string
          workspace_id: string
        }
        Update: {
          amount?: number | null
          booked_at?: string | null
          booking_key?: string
          currency?: string | null
          id?: string
          is_bundle?: boolean
          item_count?: number | null
          sale_state?: string
          seller_account_id?: string
          title?: string
          transaction_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_sale_draft_sources_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      vinted_selling_category_snapshots: {
        Row: {
          categories: NonNullable<Json>
          connection_id: string
          external_account_id: string
          observed_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          categories: NonNullable<Json>
          connection_id: string
          external_account_id: string
          observed_at: string
          workspace_id: string
        }
        Update: {
          categories?: NonNullable<Json>
          connection_id?: string
          external_account_id?: string
          observed_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_selling_category_snapsho_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      vinted_shipments: {
        Row: {
          connection_id: string
          id: number
          issue: string | null
          label_pending: boolean
          observed_at: string
          sale_id: string
          sale_state: string
          seller_id: string
          shipment_status: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          id?: never
          issue?: string | null
          label_pending?: boolean
          observed_at: string
          sale_id: string
          sale_state: string
          seller_id: string
          shipment_status?: string | null
          workspace_id: string
        }
        Update: {
          connection_id?: string
          id?: never
          issue?: string | null
          label_pending?: boolean
          observed_at?: string
          sale_id?: string
          sale_state?: string
          seller_id?: string
          shipment_status?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_shipments_workspace_id_connection_id_sale_id_fkey"
            columns: ["workspace_id", "connection_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "vinted_shipments_workspace_id_connection_id_sale_id_fkey"
            columns: ["workspace_id", "connection_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
        ]
      }
      vinted_workspace_shipping_settings: {
        Row: {
          auto_fetch: boolean
          auto_request: boolean
          prefer_print: boolean
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          auto_fetch?: boolean
          auto_request?: boolean
          prefer_print?: boolean
          workspace_id: string
        }
        Update: {
          auto_fetch?: boolean
          auto_request?: boolean
          prefer_print?: boolean
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vinted_workspace_shipping_settings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      web_push_connection_incidents: {
        Row: {
          connection_id: string
          episode_id: string
          id: number
          is_open: boolean
          provider: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          episode_id?: string
          id?: never
          is_open?: boolean
          provider: string
        }
        Update: {
          connection_id?: string
          episode_id?: string
          id?: never
          is_open?: boolean
          provider?: string
        }
        Relationships: []
      }
      web_push_deliveries: {
        Row: {
          accepted_at: string | null
          attempts: number
          binding_generation: string
          claim_token: string | null
          created_at: string
          device_id: string
          event_id: string
          finished_at: string | null
          id: string
          last_error_class: string | null
          lease_until: string | null
          next_attempt_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          attempts?: number
          binding_generation: string
          claim_token?: string | null
          created_at?: string
          device_id: string
          event_id: string
          finished_at?: string | null
          id?: string
          last_error_class?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          status?: string
        }
        Update: {
          accepted_at?: string | null
          attempts?: number
          binding_generation?: string
          claim_token?: string | null
          created_at?: string
          device_id?: string
          event_id?: string
          finished_at?: string | null
          id?: string
          last_error_class?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "web_push_deliveries_binding_generation_fkey"
            columns: ["binding_generation"]
            isOneToOne: false
            referencedRelation: "web_push_generations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "web_push_deliveries_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "web_push_devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "web_push_deliveries_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "web_push_events"
            referencedColumns: ["id"]
          },
        ]
      }
      web_push_devices: {
        Row: {
          active: boolean
          auth: string
          endpoint: string
          endpoint_fingerprint: string
          id: string
          installation_id: string
          last_confirmed_at: string
          p256dh: string
          session_id: string
          test_count: number
          test_window_at: string | null
          user_id: string
          vapid_key_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          auth: string
          endpoint: string
          endpoint_fingerprint: string
          id: string
          installation_id: string
          last_confirmed_at?: string
          p256dh: string
          session_id: string
          test_count?: number
          test_window_at?: string | null
          user_id: string
          vapid_key_id: string
        }
        Update: {
          active?: boolean
          auth?: string
          endpoint?: string
          endpoint_fingerprint?: string
          id?: string
          installation_id?: string
          last_confirmed_at?: string
          p256dh?: string
          session_id?: string
          test_count?: number
          test_window_at?: string | null
          user_id?: string
          vapid_key_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "web_push_devices_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "web_push_generations"
            referencedColumns: ["id"]
          },
        ]
      }
      web_push_events: {
        Row: {
          category: string
          connection_id: string | null
          created_at: string
          expires_at: string
          id: string
          payload: NonNullable<Json>
          source_key: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          connection_id?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          payload: NonNullable<Json>
          source_key: string
          workspace_id: string
        }
        Update: {
          category?: string
          connection_id?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          payload?: NonNullable<Json>
          source_key?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "web_push_events_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      web_push_generations: {
        Row: {
          created_at: string
          id: string
          revoked_at: string | null
          token_hash: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id: string
          revoked_at?: string | null
          token_hash: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          revoked_at?: string | null
          token_hash?: string
          user_id?: string | null
        }
        Relationships: []
      }
      web_push_preferences: {
        Row: {
          categories: string[]
          device_id: string
          id: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          categories?: string[]
          device_id: string
          id?: never
          workspace_id: string
        }
        Update: {
          categories?: string[]
          device_id?: string
          id?: never
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "web_push_preferences_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "web_push_devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "web_push_preferences_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_configs: {
        Row: {
          created_at: string
          custom_webhook_enabled: boolean
          custom_webhook_url: string | null
          discord_enabled: boolean
          discord_webhook_url: string | null
          id: string
          notify_on_low_margin: boolean
          notify_on_purchase: boolean
          notify_on_sale: boolean
          sale_sound_enabled: boolean | null
          sound_enabled: boolean
          telegram_bot_token: string | null
          telegram_chat_id: string | null
          telegram_enabled: boolean
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          custom_webhook_enabled?: boolean
          custom_webhook_url?: string | null
          discord_enabled?: boolean
          discord_webhook_url?: string | null
          id?: string
          notify_on_low_margin?: boolean
          notify_on_purchase?: boolean
          notify_on_sale?: boolean
          sale_sound_enabled?: boolean | null
          sound_enabled?: boolean
          telegram_bot_token?: string | null
          telegram_chat_id?: string | null
          telegram_enabled?: boolean
          updated_at?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          custom_webhook_enabled?: boolean
          custom_webhook_url?: string | null
          discord_enabled?: boolean
          discord_webhook_url?: string | null
          id?: string
          notify_on_low_margin?: boolean
          notify_on_purchase?: boolean
          notify_on_sale?: boolean
          sale_sound_enabled?: boolean | null
          sound_enabled?: boolean
          telegram_bot_token?: string | null
          telegram_chat_id?: string | null
          telegram_enabled?: boolean
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_configs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_dispatch_claims: {
        Row: {
          channel: string
          claimed_at: string
          delivered_at: string | null
          event: string
          id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          claimed_at?: string
          delivered_at?: string | null
          event: string
          id?: string
          workspace_id: string
        }
        Update: {
          channel?: string
          claimed_at?: string
          delivered_at?: string | null
          event?: string
          id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_dispatch_claims_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_company_profiles: {
        Row: {
          bank_account_holder: string | null
          bank_name: string | null
          bic: string | null
          city: string | null
          company_name: string | null
          country_code: string | null
          created_at: string
          email: string | null
          federal_state: string | null
          house_number: string | null
          iban: string | null
          legal_form: string | null
          legal_name: string | null
          logo_path: string | null
          mailing_address_enabled: boolean
          mailing_city: string | null
          mailing_country_code: string | null
          mailing_house_number: string | null
          mailing_postal_code: string | null
          mailing_street: string | null
          phone: string | null
          postal_code: string | null
          street: string | null
          tax_number: string | null
          tax_office: string | null
          updated_at: string
          vat_id: string | null
          website: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          bank_account_holder?: string | null
          bank_name?: string | null
          bic?: string | null
          city?: string | null
          company_name?: string | null
          country_code?: string | null
          created_at?: string
          email?: string | null
          federal_state?: string | null
          house_number?: string | null
          iban?: string | null
          legal_form?: string | null
          legal_name?: string | null
          logo_path?: string | null
          mailing_address_enabled?: boolean
          mailing_city?: string | null
          mailing_country_code?: string | null
          mailing_house_number?: string | null
          mailing_postal_code?: string | null
          mailing_street?: string | null
          phone?: string | null
          postal_code?: string | null
          street?: string | null
          tax_number?: string | null
          tax_office?: string | null
          updated_at?: string
          vat_id?: string | null
          website?: string | null
          workspace_id: string
        }
        Update: {
          bank_account_holder?: string | null
          bank_name?: string | null
          bic?: string | null
          city?: string | null
          company_name?: string | null
          country_code?: string | null
          created_at?: string
          email?: string | null
          federal_state?: string | null
          house_number?: string | null
          iban?: string | null
          legal_form?: string | null
          legal_name?: string | null
          logo_path?: string | null
          mailing_address_enabled?: boolean
          mailing_city?: string | null
          mailing_country_code?: string | null
          mailing_house_number?: string | null
          mailing_postal_code?: string | null
          mailing_street?: string | null
          phone?: string | null
          postal_code?: string | null
          street?: string | null
          tax_number?: string | null
          tax_office?: string | null
          updated_at?: string
          vat_id?: string | null
          website?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_company_profiles_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_licenses: {
        Row: {
          access_source: string
          account_subscription_id: number | null
          beta_application_id: string | null
          created_at: string
          ended_at: string | null
          ends_at: string | null
          granted_days: number
          starts_at: string | null
          status: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          access_source?: string
          account_subscription_id?: number | null
          beta_application_id?: string | null
          created_at?: string
          ended_at?: string | null
          ends_at?: string | null
          granted_days: number
          starts_at?: string | null
          status?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          access_source?: string
          account_subscription_id?: number | null
          beta_application_id?: string | null
          created_at?: string
          ended_at?: string | null
          ends_at?: string | null
          granted_days?: number
          starts_at?: string | null
          status?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_licenses_account_subscription_id_fkey"
            columns: ["account_subscription_id"]
            isOneToOne: false
            referencedRelation: "cloud_beta_subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_licenses_beta_application_id_fkey"
            columns: ["beta_application_id"]
            isOneToOne: true
            referencedRelation: "beta_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_licenses_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_members: {
        Row: {
          created_at: string
          id: string
          role: string
          team_role_id: number | null
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role?: string
          team_role_id?: number | null
          user_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: string
          team_role_id?: number | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "member_team_role"
            columns: ["workspace_id", "team_role_id"]
            isOneToOne: false
            referencedRelation: "team_roles"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "workspace_members_user_id_profiles_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_members_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspaces: {
        Row: {
          archived_at: string | null
          created_at: string
          currency: string
          id: string
          min_profit_amount: number
          min_roi_percent: number
          name: string
          numbering_timezone: string
          setup_completed_at: string | null
          shop_enabled: boolean
          shop_entitled: boolean
          shop_version: number
          tax_mode: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          currency?: string
          id?: string
          min_profit_amount?: number
          min_roi_percent?: number
          name: string
          numbering_timezone?: string
          setup_completed_at?: string | null
          shop_enabled?: boolean
          shop_entitled?: boolean
          shop_version?: number
          tax_mode?: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          currency?: string
          id?: string
          min_profit_amount?: number
          min_roi_percent?: number
          name?: string
          numbering_timezone?: string
          setup_completed_at?: string | null
          shop_enabled?: boolean
          shop_entitled?: boolean
          shop_version?: number
          tax_mode?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      inventory_item_sale_states: {
        Row: {
          active_sale_count: number
          active_sale_id: string | null
          inventory_item_id: string
          sale_state: string | null
          workspace_id: string
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "inventory_items_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_visible_account_entries: {
        Row: {
          body: NonNullable<Json>
          connection_id: string
          conversation_read_version: string | null
          external_id: string
          favorite_notification_version: number | null
          id: string
          kind: string
          observed_at: string
          parent_id: string | null
          sort_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          body?: Json | null
          connection_id?: string | null
          conversation_read_version?: string | null
          external_id?: string | null
          favorite_notification_version?: number | null
          id?: string | null
          kind?: string | null
          observed_at?: string | null
          parent_id?: string | null
          sort_at?: string | null
          workspace_id?: string | null
        }
        Update: {
          body?: Json | null
          connection_id?: string | null
          conversation_read_version?: string | null
          external_id?: string | null
          favorite_notification_version?: number | null
          id?: string | null
          kind?: string | null
          observed_at?: string | null
          parent_id?: string | null
          sort_at?: string | null
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_account_entries_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "marketplace_account_entries_workspace_id_connection_id_par_fkey"
            columns: ["workspace_id", "connection_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "marketplace_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
          {
            foreignKeyName: "marketplace_account_entries_workspace_id_connection_id_par_fkey"
            columns: ["workspace_id", "connection_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "marketplace_visible_account_entries"
            referencedColumns: ["workspace_id", "connection_id", "id"]
          },
        ]
      }
      partner_commissions: {
        Row: {
          account_id: string
          available_at: string | null
          first_order: boolean
          id: number
          invoice_id: string
          paid_at: string
          paid_cents: number
          partner_id: number | null
          recurring: boolean | null
          reward_cents: number | null
          state: string | null
          stripe_code_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "membership_receipts_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: true
            referencedRelation: "account_subscription_credit_grants"
            referencedColumns: ["stripe_invoice_id"]
          },
          {
            foreignKeyName: "membership_receipts_partner_id_fkey"
            columns: ["partner_id"]
            isOneToOne: false
            referencedRelation: "referral_partners"
            referencedColumns: ["id"]
          },
        ]
      }
      sniper_active_feed_sources: {
        Row: {
          brand_id: number | null
          brand_ids: number[]
          brand_names: string[]
          catalog_id: number | null
          consecutive_failures: number
          coverage_checked_at: string | null
          coverage_status: string
          created_at: string
          deleted_at: string | null
          excluded_title_keywords: string[]
          filter_format_version: number
          filter_revision: number
          id: string
          is_active: boolean
          is_seeded: boolean
          is_standard: boolean
          keyword_mode: string
          last_attempt_at: string | null
          last_error_at: string | null
          last_error_kind: string | null
          last_error_message: string | null
          last_polled_at: string | null
          last_request_duration_ms: number | null
          last_source_external_ids: string[]
          last_status: string
          last_success_at: string | null
          marketplace: string
          newest_external_id: number | null
          next_attempt_at: string | null
          notes: string | null
          poll_interval_ms: number
          price_from: number | null
          price_to: number | null
          query_key: string
          request_cursor: number
          reset_baseline_external_id: string | null
          results_reset_at: string | null
          run_state: string
          search_text: string | null
          seeded_requests: number[]
          shared_filter_count: number
          title: string
          title_keywords: string[]
          updated_at: string
        }
        ComputedFields: never
        Relationships: []
      }
      sniper_needed_feed_sources: {
        Row: {
          feed_count: number
          key: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      vinted_account_phones: {
        Row: {
          connection_id: string
          id: number
          phone_number: string | null
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          connection_id?: string | null
          id?: number | null
          phone_number?: string | null
          user_id?: string | null
          workspace_id?: string | null
        }
        Update: {
          connection_id?: string | null
          id?: number | null
          phone_number?: string | null
          user_id?: string | null
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vinted_account_phone_entries_workspace_id_connection_id_fkey"
            columns: ["workspace_id", "connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "vinted_account_phone_entries_workspace_id_user_id_fkey"
            columns: ["workspace_id", "user_id"]
            isOneToOne: false
            referencedRelation: "workspace_members"
            referencedColumns: ["workspace_id", "user_id"]
          },
        ]
      }
    }
    Functions: {
      accept_beta_application: {
        Args: { p_application_id: string; p_granted_days: number }
        Returns: {
          auth_user_id: string | null
          consent_at: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          email: string
          first_name: string
          granted_days: number | null
          id: string
          invitation_expires_at: string | null
          invitation_last_error: string | null
          invitation_sent_at: string | null
          invitation_status: string
          last_name: string
          operator_email_last_error: string | null
          operator_email_sent_at: string | null
          operator_email_status: string
          receipt_email_last_error: string | null
          receipt_email_sent_at: string | null
          receipt_email_status: string
          registered_at: string | null
          registration_link_kind: string
          rejection_email_last_error: string | null
          rejection_email_sent_at: string | null
          rejection_email_status: string
          revoked_at: string | null
          status: string
          withdrawal_last_error: string | null
          withdrawal_status: string
          withdrawal_user_id: string | null
          withdrawal_workspace_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "beta_applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      accept_team_invitation: {
        Args: { p_token_hash: string; p_user_id: string }
        Returns: Json
      }
      account_beta_checkout_capacity: {
        Args: { p_actor: string }
        Returns: number
      }
      account_beta_checkout_claim: {
        Args: { p_actor: string; p_seats: number }
        Returns: {
          account_id: string | null
          addon_seats: number | null
          attempt_started_at: string
          cancels_at: string | null
          checkout_attempt: string
          checkout_session_id: string | null
          customer_id: string | null
          first_paid_at: string | null
          id: number
          paid_from: string | null
          paid_until: string | null
          period_credit_granted: number | null
          plan_key: string
          reconciled_at: string | null
          revision: number
          scheduled_plan_key: string | null
          seats: number
          subscription_id: string | null
          subscription_status: string
          workspace_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "cloud_beta_subscriptions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      account_beta_credit_balance: {
        Args: { p_actor: string; p_workspace: string }
        Returns: Json
      }
      account_beta_free_inventory: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      account_beta_has_access: {
        Args: {
          p_booking: Omit<
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["Row"],
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      account_beta_license: { Args: { p_actor: string }; Returns: Json }
      account_beta_owns_workspace: {
        Args: { p_actor: string; p_workspace: string }
        Returns: boolean
      }
      account_beta_status: { Args: { p_actor: string }; Returns: Json }
      account_beta_used: { Args: { p_booking: number }; Returns: number }
      account_cloud_addon_apply: {
        Args: {
          p_actor: string
          p_cancels_at: string
          p_change_id: string
          p_expected_update: string
          p_invoice_id: string
          p_paid_until: string
          p_parent_id: string
          p_status: string
          p_subscription_id: string
        }
        Returns: string
      }
      account_cloud_addon_seats: {
        Args: {
          p_booking: Omit<
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["Row"],
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["ComputedFields"]
          >
        }
        Returns: number
      }
      account_cloud_addons: {
        Args: {
          p_booking: Omit<
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["Row"],
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["ComputedFields"]
          >
        }
        Returns: {
          cancels_at: string
          change_id: string
          paid_until: string
          quantity: number
        }[]
      }
      account_subscription_apply: {
        Args: {
          p_actor: string
          p_addon_seats?: number
          p_cancels_at: string
          p_change_id?: string
          p_invoice_id: string
          p_paid_from: string
          p_paid_until: string
          p_plan_key: string
          p_proration_at?: string
          p_revision: number
          p_status: string
          p_subscription_id: string
        }
        Returns: {
          account_id: string | null
          addon_seats: number | null
          attempt_started_at: string
          cancels_at: string | null
          checkout_attempt: string
          checkout_session_id: string | null
          customer_id: string | null
          first_paid_at: string | null
          id: number
          paid_from: string | null
          paid_until: string | null
          period_credit_granted: number | null
          plan_key: string
          reconciled_at: string | null
          revision: number
          scheduled_plan_key: string | null
          seats: number
          subscription_id: string | null
          subscription_status: string
          workspace_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "cloud_beta_subscriptions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      account_subscription_change_claim: {
        Args: { p_actor: string; p_change_id: string }
        Returns: {
          account_id: string
          addon_cancels_at: string | null
          addon_paid_until: string | null
          addon_reconciled_at: string | null
          addon_status: string | null
          addon_subscription_id: string | null
          booking_id: number
          created_at: string
          details: NonNullable<Json>
          expected_revision: number
          expires_at: string
          id: string
          invoice_id: string | null
          schedule_id: string | null
          status: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "account_subscription_changes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      account_subscription_change_create: {
        Args: {
          p_actor: string
          p_booking_id: number
          p_details: Json
          p_expected_revision: number
        }
        Returns: {
          account_id: string
          addon_cancels_at: string | null
          addon_paid_until: string | null
          addon_reconciled_at: string | null
          addon_status: string | null
          addon_subscription_id: string | null
          booking_id: number
          created_at: string
          details: NonNullable<Json>
          expected_revision: number
          expires_at: string
          id: string
          invoice_id: string | null
          schedule_id: string | null
          status: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "account_subscription_changes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      account_subscription_change_update: {
        Args: {
          p_change_id: string
          p_invoice_id?: string
          p_schedule_id?: string
          p_status: string
        }
        Returns: {
          account_id: string
          addon_cancels_at: string | null
          addon_paid_until: string | null
          addon_reconciled_at: string | null
          addon_status: string | null
          addon_subscription_id: string | null
          booking_id: number
          created_at: string
          details: NonNullable<Json>
          expected_revision: number
          expires_at: string
          id: string
          invoice_id: string | null
          schedule_id: string | null
          status: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "account_subscription_changes"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      account_subscription_checkout_claim: {
        Args: { p_actor: string; p_addon_seats?: number; p_plan_key: string }
        Returns: {
          account_id: string | null
          addon_seats: number | null
          attempt_started_at: string
          cancels_at: string | null
          checkout_attempt: string
          checkout_session_id: string | null
          customer_id: string | null
          first_paid_at: string | null
          id: number
          paid_from: string | null
          paid_until: string | null
          period_credit_granted: number | null
          plan_key: string
          reconciled_at: string | null
          revision: number
          scheduled_plan_key: string | null
          seats: number
          subscription_id: string | null
          subscription_status: string
          workspace_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "cloud_beta_subscriptions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      account_subscription_checkout_eligible: {
        Args: { p_actor: string; p_plan_key: string }
        Returns: boolean
      }
      account_subscription_new_included_limit: {
        Args: {
          p_booking: Omit<
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["Row"],
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["ComputedFields"]
          >
        }
        Returns: number
      }
      account_subscription_plan: { Args: { p_plan_key: string }; Returns: Json }
      account_subscription_prepare: {
        Args: { p_booking_id: number }
        Returns: {
          account_id: string | null
          addon_seats: number | null
          attempt_started_at: string
          cancels_at: string | null
          checkout_attempt: string
          checkout_session_id: string | null
          customer_id: string | null
          first_paid_at: string | null
          id: number
          paid_from: string | null
          paid_until: string | null
          period_credit_granted: number | null
          plan_key: string
          reconciled_at: string | null
          revision: number
          scheduled_plan_key: string | null
          seats: number
          subscription_id: string | null
          subscription_status: string
          workspace_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "cloud_beta_subscriptions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      account_subscription_slot_counts: {
        Args: { p_booking_id: number }
        Returns: {
          addon_used: number
          included_used: number
        }[]
      }
      account_subscription_team: { Args: { p_actor: string }; Returns: Json }
      account_subscription_validate_change: {
        Args: {
          p_booking: Omit<
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["Row"],
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["ComputedFields"]
          >
          p_target_plan: string
        }
        Returns: undefined
      }
      account_subscription_validate_quote: {
        Args: {
          p_booking: Omit<
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["Row"],
            Database["public"]["Tables"]["cloud_beta_subscriptions"]["ComputedFields"]
          >
          p_details: Json
        }
        Returns: undefined
      }
      account_subscription_workspace_paid_until: {
        Args: { p_workspace_id: string }
        Returns: string
      }
      account_team_member_limit: {
        Args: { p_plan_key: string }
        Returns: number
      }
      activate_beta_access: {
        Args: Record<PropertyKey, never>
        Returns: {
          access_source: string
          account_subscription_id: number | null
          beta_application_id: string | null
          created_at: string
          ended_at: string | null
          ends_at: string | null
          granted_days: number
          starts_at: string | null
          status: string
          updated_at: string
          workspace_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "workspace_licenses"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      add_purchase_lines: {
        Args: { p_lines: Json; p_purchase_id: string; p_workspace_id: string }
        Returns: Json
      }
      ai_connection_access_token_hook: { Args: { event: Json }; Returns: Json }
      ai_connection_call: {
        Args: { p_action: string; p_input?: Json; p_request_id?: string }
        Returns: Json
      }
      ai_connection_configure: {
        Args: {
          p_access_mode: string
          p_authorization_id?: string
          p_connection_ids: string[]
          p_expected_access_mode?: string
          p_expected_connection_ids?: string[]
          p_expected_permissions?: Json
          p_id?: string
          p_permissions: Json
          p_workspace_id: string
        }
        Returns: string
      }
      ai_connection_connected: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      ai_connection_context: { Args: Record<PropertyKey, never>; Returns: Json }
      ai_connection_execution_valid: {
        Args: {
          p_connection_id: string
          p_grant_id: string
          p_requested_by: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      ai_connection_grant: {
        Args: {
          p_access_mode: string
          p_authorization_id: string
          p_connection_ids?: string[]
          p_workspace_id: string
        }
        Returns: string
      }
      ai_connection_image_upload: {
        Args: {
          p_auth_session_id: string
          p_expected_revision?: number
          p_grant_id: string
          p_image_id: string
          p_operation: string
          p_request_id?: string
        }
        Returns: Json
      }
      ai_connection_listing_job_valid: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      ai_connection_original_photos: {
        Args: {
          p_auth_session_id: string
          p_grant_id: string
          p_operation: string
          p_request_id: string
        }
        Returns: Json
      }
      ai_connection_permission: {
        Args: {
          g: Omit<
            Database["public"]["Tables"]["ai_connections"]["Row"],
            Database["public"]["Tables"]["ai_connections"]["ComputedFields"]
          >
          p_action: string
          p_input: Json
        }
        Returns: string
      }
      ai_connection_price_valid: {
        Args: {
          p_action: Omit<
            Database["public"]["Tables"]["marketplace_account_actions"]["Row"],
            Database["public"]["Tables"]["marketplace_account_actions"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      ai_connection_revoke: { Args: { p_id: string }; Returns: undefined }
      ai_connection_scope: {
        Args: {
          g: Omit<
            Database["public"]["Tables"]["ai_connections"]["Row"],
            Database["public"]["Tables"]["ai_connections"]["ComputedFields"]
          >
        }
        Returns: {
          ai_connection_id: string
          connection_id: string
        }[]
      }
      ai_connection_settings: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      ai_connection_token_grant: {
        Args: { p_client_id: string; p_code: string }
        Returns: string
      }
      ai_connection_update: {
        Args: {
          p_access_mode: string
          p_connection_ids: string[]
          p_expected_access_mode: string
          p_expected_connection_ids: string[]
          p_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      ai_sale_draft_valid: { Args: { p_draft: Json }; Returns: boolean }
      allocate_integer_cents: {
        Args: { p_total_cents: number; p_weights: number[] }
        Returns: number[]
      }
      archive_label_reference: {
        Args: {
          p_expected_version: number
          p_reference_id: number
          p_request_id: string
        }
        Returns: Json
      }
      archive_size_reference: {
        Args: {
          p_archived: boolean
          p_expected_version: number
          p_id: number
          p_request_id: string
        }
        Returns: Json
      }
      article_list_figures: {
        Args: { p_workspace_id: string }
        Returns: {
          article_id: string
          available: number
          deletable: boolean
          inventory_value: number
          is_item: boolean
          on_hand: number
          reserved: number
          sellable_quantity: number
        }[]
      }
      assert_workspace_shop: {
        Args: { p_workspace_id: string }
        Returns: undefined
      }
      begin_beta_registration: {
        Args: { p_request_id: string; p_token_hash: string }
        Returns: Json
      }
      beta_application_attempt: {
        Args: {
          p_max_per_origin: number
          p_max_total: number
          p_origin_hash: string
        }
        Returns: boolean
      }
      book_bank_transaction: {
        Args: {
          p_booked_at: string
          p_store_order_id?: string
          p_transaction_id: string
          p_workspace_id: string
        }
        Returns: {
          amount: number
          booked_at: string | null
          booking_date: string
          counterparty_iban: string | null
          counterparty_name: string
          created_at: string
          currency: string
          id: string
          match_json: Json | null
          notes: string | null
          purpose: string
          source_format: string | null
          status: string
          value_date: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "bank_transactions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      build_purchase_costing_plan: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: Json
      }
      bundle_shipping_orders: {
        Args: {
          p_bundled_item_titles: string[]
          p_carrier: string
          p_customer: Json
          p_item_condition: string
          p_item_sku: string
          p_item_title: string
          p_notes: string
          p_order_date: string
          p_order_ids: string[]
          p_order_number: string
          p_package_type: string
          p_platform: string
          p_sale_price: number
          p_workspace_id: string
        }
        Returns: {
          bundled_item_titles: string[] | null
          bundled_order_ids: string[] | null
          bundled_orders_snapshot: Json | null
          carrier: string
          carrier_transaction_id: string | null
          created_at: string
          customer: NonNullable<Json>
          id: string
          is_bundled: boolean
          item_condition: string | null
          item_sku: string | null
          item_title: string
          label_price: number | null
          notes: string | null
          order_date: string
          order_number: string
          package_type: string
          platform: string
          sale_id: string | null
          sale_price: number
          shipped_at: string | null
          status: string
          tracking_number: string | null
          tracking_url: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "shipping_orders"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      can_access_workspace: { Args: { ws_id: string }; Returns: boolean }
      can_administer_workspace: { Args: { ws_id: string }; Returns: boolean }
      can_edit_workspace: { Args: { ws_id: string }; Returns: boolean }
      can_manage_company_logo_path: {
        Args: { p_path: string }
        Returns: boolean
      }
      can_manage_vinted_account_phone: {
        Args: {
          p_connection_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      can_read_label_image: { Args: { p_path: string }; Returns: boolean }
      can_read_label_library: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      capture_ebay_team_publication: {
        Args: { p_actor: string; p_connection_id: string; p_listing_id: string }
        Returns: undefined
      }
      capture_purchase_package_contents: {
        Args: {
          p_items: Json
          p_purchase_line_id: string
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      change_beta_duration: {
        Args: {
          p_action: string
          p_application_id: string
          p_days: number
          p_request_id: string
        }
        Returns: {
          access_source: string
          account_subscription_id: number | null
          beta_application_id: string | null
          created_at: string
          ended_at: string | null
          ends_at: string | null
          granted_days: number
          starts_at: string | null
          status: string
          updated_at: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "workspace_licenses"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      check_team_invitation_capacity: {
        Args: {
          p_invitation: Omit<
            Database["public"]["Tables"]["team_invitations"]["Row"],
            Database["public"]["Tables"]["team_invitations"]["ComputedFields"]
          >
        }
        Returns: undefined
      }
      claim_beta_lifecycle_operation: {
        Args: {
          p_action: string
          p_application_id: string
          p_request_id: string
        }
        Returns: {
          action: string
          application_id: string | null
          created_at: string
          id: number
          lease_expires_at: string
          lease_id: string
          request_id: string
          result: NonNullable<Json>
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "beta_lifecycle_operations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      claim_server_webhook_dispatch: {
        Args: { p_channel: string; p_event: string; p_workspace_id: string }
        Returns: boolean
      }
      clear_sniper_favorites: {
        Args: { p_expected_user_id: string; p_workspace_id: string }
        Returns: boolean
      }
      cloud_beta_is_paid: { Args: { p_workspace_id: string }; Returns: boolean }
      cloud_beta_release_expired: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      community_admin_signal: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      community_can_listen: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      community_case_held: {
        Args: {
          p_case: Omit<
            Database["public"]["Tables"]["community_chat_cases"]["Row"],
            Database["public"]["Tables"]["community_chat_cases"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      community_chat_case_summary: {
        Args: {
          p_case: Omit<
            Database["public"]["Tables"]["community_chat_cases"]["Row"],
            Database["public"]["Tables"]["community_chat_cases"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      community_chat_cleanup: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      community_chat_contact: {
        Args: { p_payload: Json; p_user: string }
        Returns: Json
      }
      community_chat_decide: {
        Args: { p_payload: Json; p_user: string }
        Returns: Json
      }
      community_chat_open_reports: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      community_chat_page: {
        Args: { p_direct_id: number; p_payload: Json }
        Returns: Json
      }
      community_chat_people: {
        Args: { p_query: string; p_user: string }
        Returns: Json
      }
      community_chat_read: {
        Args: { p_payload: Json; p_restriction: Json; p_user: string }
        Returns: Json
      }
      community_chat_report: {
        Args: { p_payload: Json; p_user: string }
        Returns: Json
      }
      community_chat_reports_page: { Args: { p_payload: Json }; Returns: Json }
      community_chat_request: {
        Args: { p_action: string; p_payload: Json }
        Returns: Json
      }
      community_chat_restriction: {
        Args: { p_case?: number; p_user: string }
        Returns: Json
      }
      community_chat_review: {
        Args: { p_payload: Json; p_user: string }
        Returns: Json
      }
      community_chat_send: {
        Args: { p_payload: Json; p_user: string }
        Returns: Json
      }
      community_cleanup: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      community_direct_summary: {
        Args: {
          p_chat: Omit<
            Database["public"]["Tables"]["community_direct_chats"]["Row"],
            Database["public"]["Tables"]["community_direct_chats"]["ComputedFields"]
          >
          p_peer: string
        }
        Returns: Json
      }
      community_feedback_cleanup: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      community_feedback_request: {
        Args: { p_action: string; p_payload: Json }
        Returns: Json
      }
      community_jpeg_dimensions: {
        Args: { p_bytes: string }
        Returns: number[]
      }
      community_limit: {
        Args: { p_count: number; p_scope: string; p_seconds: number }
        Returns: undefined
      }
      community_minimize_cases: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      community_moderation_checked: {
        Args: { p_basis: string; p_case_id: number; p_operator_id: string }
        Returns: undefined
      }
      community_moderation_due: {
        Args: Record<PropertyKey, never>
        Returns: {
          case_id: number
          due_at: string
          review_kind: string
        }[]
      }
      community_notice_allowed: {
        Args: { p_entity: string; p_target: string; p_user: string }
        Returns: boolean
      }
      community_notification_cleanup: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      community_notify: {
        Args: {
          p_entity: string
          p_kind: string
          p_recipient: string
          p_target: string
        }
        Returns: undefined
      }
      community_notify_message: {
        Args: {
          p_entity: string
          p_kind: string
          p_message_id: number
          p_recipient: string
          p_target: string
        }
        Returns: undefined
      }
      community_paid: { Args: { p_user_id: string }; Returns: boolean }
      community_person: { Args: { p_user_id: string }; Returns: Json }
      community_post: {
        Args: {
          p_admin: boolean
          p_post: Omit<
            Database["public"]["Tables"]["feedback_posts"]["Row"],
            Database["public"]["Tables"]["feedback_posts"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      community_post_activity: { Args: { p_post_id: number }; Returns: Json }
      community_post_held: {
        Args: {
          p_post: Omit<
            Database["public"]["Tables"]["feedback_posts"]["Row"],
            Database["public"]["Tables"]["feedback_posts"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      community_request: {
        Args: { p_action: string; p_payload?: Json }
        Returns: Json
      }
      community_signal: { Args: { p_user_id: string }; Returns: undefined }
      community_ticket_request: {
        Args: { p_action: string; p_payload: Json }
        Returns: Json
      }
      community_ticket_summary: {
        Args: {
          p_admin: boolean
          p_ticket: Omit<
            Database["public"]["Tables"]["support_tickets"]["Row"],
            Database["public"]["Tables"]["support_tickets"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      community_upload: { Args: { p_bytes: string }; Returns: string }
      company_document_party: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      complete_beta_invitation: {
        Args: {
          p_error: string
          p_lease_id: string
          p_request_id: string
          p_sent: boolean
        }
        Returns: Json
      }
      complete_beta_registration: {
        Args: { p_lease_id: string; p_request_id: string }
        Returns: Json
      }
      complete_beta_withdrawal: {
        Args: { p_lease_id: string; p_request_id: string }
        Returns: undefined
      }
      complete_label_image: {
        Args: {
          p_actor_id: string
          p_allowed_use: string
          p_asset_id: number
          p_attribution: string
          p_height: number
          p_mime_type: string
          p_original_bytes: number
          p_width: number
        }
        Returns: Json
      }
      complete_sniper_search_filter_run: {
        Args: {
          p_cursor: number
          p_diagnostics?: Json
          p_listings: Json
          p_query_id: string
          p_revision: number
        }
        Returns: Json
      }
      confirm_partner_payout: {
        Args: {
          p_actor: string
          p_expected: number
          p_items: number[]
          p_partner: number
          p_request: string
        }
        Returns: undefined
      }
      correct_purchase_costing: {
        Args: {
          p_costs: Json
          p_lines: Json
          p_purchase_id: string
          p_purchase_price: number
          p_reason: string
          p_workspace_id: string
        }
        Returns: Json
      }
      correct_purchase_costing_with_inventory: {
        Args: {
          p_costs: Json
          p_lines: Json
          p_purchase_id: string
          p_purchase_price: number
          p_reason: string
          p_workspace_id: string
        }
        Returns: Json
      }
      create_catalog_product_variant: {
        Args: {
          p_color: string
          p_ean: string
          p_listing_price: number
          p_product_id: string
          p_size: string
          p_sku: string
          p_workspace_id: string
        }
        Returns: {
          archived_at: string | null
          archived_by: string | null
          brand: string | null
          brand_id: string | null
          category: string | null
          category_id: string | null
          color: string | null
          condition: string | null
          condition_notes: string | null
          created_at: string
          description: string | null
          ean: string | null
          id: string
          is_public_store: boolean
          listing_price: number | null
          material: string | null
          model: string | null
          seo_description: string | null
          seo_title: string | null
          size: string | null
          sku: string | null
          title: string
          tracking_mode: string
          updated_at: string
          url_handle: string | null
          variant_group_id: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "catalog_products"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_label_draft: {
        Args: { p_brand_id: number; p_request_id: string }
        Returns: Json
      }
      create_or_get_invoice: {
        Args: {
          p_invoice: Json
          p_items: Json
          p_sale_id: string
          p_store_order_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      create_purchase: {
        Args: {
          p_expenses?: Json
          p_lines?: Json
          p_purchase: Json
          p_workspace_id: string
        }
        Returns: Json
      }
      create_team_email_invitation: {
        Args: {
          p_actor: string
          p_email: string
          p_expires_at: string
          p_role: string
          p_team_role_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      create_team_invitation: {
        Args: {
          p_actor: string
          p_email: string
          p_expires_at: string
          p_role: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      current_user_is_accountant: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      dashboard_sale_page: {
        Args: {
          p_from: string
          p_page: number
          p_page_size: number
          p_platform: string
          p_to: string
          p_workspace_id: string
        }
        Returns: Json
      }
      delete_purchase_draft: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: undefined
      }
      delete_rejected_beta_application: {
        Args: { p_application_id: string }
        Returns: string
      }
      delete_sniper_query: { Args: { p_id: string }; Returns: undefined }
      delete_sniper_watchlist: {
        Args: { p_id: string; p_workspace_id: string }
        Returns: undefined
      }
      delete_unused_article: {
        Args: {
          p_article_id: string
          p_article_kind: string
          p_workspace_id: string
        }
        Returns: Json
      }
      discard_label_draft: {
        Args: {
          p_expected_version: number
          p_request_id: string
          p_revision_id: number
        }
        Returns: Json
      }
      discard_team_invitation: {
        Args: { p_invitation_id: number }
        Returns: undefined
      }
      ebay_begin_authorization: {
        Args: {
          p_environment: string
          p_state_hash: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      ebay_cache_can_read: {
        Args: {
          p_account_id: string
          p_environment: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      ebay_cache_claim: { Args: { p_environment: string }; Returns: Json }
      ebay_cache_delay: {
        Args: {
          p_connection_id: string
          p_delay_seconds: number
          p_operation_id: string
          p_scan_id: number
          p_version: number
        }
        Returns: undefined
      }
      ebay_cache_finish: {
        Args: {
          p_connection_id: string
          p_encrypted_tokens?: string
          p_needs_login?: boolean
          p_observed?: boolean
          p_operation_id: string
          p_scan_id: number
          p_version: number
        }
        Returns: boolean
      }
      ebay_cache_page: {
        Args: {
          p_complete: boolean
          p_connection_id: string
          p_offset: number
          p_operation_id: string
          p_rows: Json
          p_scan_id: number
          p_total: number
          p_version: number
        }
        Returns: boolean
      }
      ebay_cache_read: {
        Args: {
          p_connection_id: string
          p_environment: string
          p_kind: string
          p_page?: number
          p_workspace_id: string
        }
        Returns: Json
      }
      ebay_cache_refresh: {
        Args: {
          p_connection_id: string
          p_environment: string
          p_kind: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      ebay_can_connect: { Args: { p_workspace_id: string }; Returns: boolean }
      ebay_claim_connection: {
        Args: {
          p_connection_id: string
          p_operation_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      ebay_clear_order_recorded_elsewhere: {
        Args: {
          p_connection_id: string
          p_source_key: string
          p_user_id: string
        }
        Returns: boolean
      }
      ebay_close_sale_draft: {
        Args: {
          p_environment: string
          p_reason: string
          p_sale_id: string
          p_source_key: string
          p_state: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      ebay_complete_authorization: {
        Args: {
          p_connection_id: string
          p_encrypted_tokens: string
          p_external_account_id: string
          p_username: string
          p_version: number
        }
        Returns: boolean
      }
      ebay_consume_authorization: {
        Args: { p_state_hash: string }
        Returns: Json
      }
      ebay_delete_account: {
        Args: { p_environment: string; p_external_account_id: string }
        Returns: undefined
      }
      ebay_disconnect: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: boolean
      }
      ebay_existing_sales_read: {
        Args: {
          p_connection_id: string
          p_page?: number
          p_workspace_id: string
        }
        Returns: Json
      }
      ebay_finish_read: {
        Args: {
          p_connection_id: string
          p_encrypted_tokens?: string
          p_needs_login?: boolean
          p_observed?: boolean
          p_operation_id: string
          p_version: number
        }
        Returns: boolean
      }
      ebay_get_order_booking: {
        Args: {
          p_connection_id: string
          p_source_key: string
          p_user_id: string
        }
        Returns: Json
      }
      ebay_import_target: {
        Args: { p_target: Json; p_workspace_id: string }
        Returns: Json
      }
      ebay_link_existing_sale: {
        Args: {
          p_assignments: Json
          p_connection_id: string
          p_reason: string
          p_sale_id: string
          p_snapshot_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      ebay_lock_draft_stock: {
        Args: { p_assignments: Json; p_workspace_id: string }
        Returns: undefined
      }
      ebay_lock_import_connection: {
        Args: {
          p_connection_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: {
          authorization_version: number
          created_at: string
          environment: string
          external_account_id: string | null
          id: string
          last_read_at: string | null
          operation_expires_at: string | null
          operation_id: string | null
          status: string
          updated_at: string
          user_id: string
          username: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "ebay_connections"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      ebay_mark_order_recorded_elsewhere: {
        Args: {
          p_connection_id: string
          p_reason: string
          p_sale_id: string
          p_snapshot_id: string
          p_user_id: string
        }
        Returns: Json
      }
      ebay_order_observer_claim: {
        Args: {
          p_allow_all?: boolean
          p_environment?: string
          p_pilot_devices?: string[]
          p_pilot_users?: string[]
        }
        Returns: Json
      }
      ebay_order_observer_delay: {
        Args: {
          p_connection_id: string
          p_delay_seconds: number
          p_operation_id: string
          p_version: number
        }
        Returns: undefined
      }
      ebay_order_observer_page: {
        Args: {
          p_complete: boolean
          p_connection_id: string
          p_from: string
          p_offset: number
          p_operation_id: string
          p_orders: Json
          p_to: string
          p_version: number
        }
        Returns: boolean
      }
      ebay_prepare_sale_draft: {
        Args: {
          p_assignments?: Json
          p_cache_id: number
          p_costs?: Json
          p_explicit?: boolean
        }
        Returns: string
      }
      ebay_record_order_sale: {
        Args: {
          p_assignments: Json
          p_connection_id: string
          p_costs: Json
          p_snapshot_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      ebay_release_sale_reservations: {
        Args: { p_draft_id: string }
        Returns: undefined
      }
      ebay_remove_article_mapping: {
        Args: {
          p_connection_id: string
          p_mapping_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      ebay_reservation_resolve: {
        Args: { p_draft_id: string; p_reason: string; p_workspace_id: string }
        Returns: boolean
      }
      ebay_reservations_read: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      ebay_sale_draft_json: {
        Args: {
          p_draft: Omit<
            Database["public"]["Tables"]["ebay_sale_drafts"]["Row"],
            Database["public"]["Tables"]["ebay_sale_drafts"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      ebay_sale_drafts_read: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      ebay_sale_notification_update: {
        Args: {
          p_action: string
          p_connection_id: string
          p_event_id: number
          p_workspace_id: string
        }
        Returns: boolean
      }
      ebay_sale_notifications_read: {
        Args: {
          p_connection_id: string
          p_page?: number
          p_workspace_id: string
        }
        Returns: Json
      }
      ebay_sale_source_issues: { Args: { p_source: Json }; Returns: Json }
      ebay_save_sale_draft: {
        Args: {
          p_assignments: Json
          p_connection_id: string
          p_costs: Json
          p_snapshot_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      ebay_set_article_mapping: {
        Args: {
          p_connection_id: string
          p_listing_id: string
          p_target: Json
          p_variation_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      ebay_store_order_snapshot: {
        Args: {
          p_booking_ready: boolean
          p_connection_id: string
          p_operation_id: string
          p_review_hash: string
          p_source: Json
          p_source_key: string
          p_user_id: string
          p_version: number
        }
        Returns: Json
      }
      ebay_valid_cents: { Args: { p_value: Json }; Returns: boolean }
      edit_label_reference: {
        Args: { p_reference_id: number; p_request_id: string }
        Returns: Json
      }
      end_listing: {
        Args: { p_listing_id: string; p_workspace_id: string }
        Returns: {
          catalog_product_id: string | null
          category_fields: NonNullable<Json>
          category_id: string | null
          created_at: string
          description: string
          end_reason: string | null
          ended_at: string | null
          id: string
          image_selection_saved: boolean
          inventory_item_id: string | null
          item_details: NonNullable<Json>
          last_listed_at: string | null
          listed_count: number
          online_since: string | null
          platform: string
          postal_code: string | null
          price: number
          price_type: string
          revision: number
          schema_revision: string | null
          shipping_price: number | null
          shipping_type: string
          source_reference: Json | null
          status: string
          target_connection_id: number | null
          title: string
          transfer_images_complete: boolean
          transfer_request_id: string | null
          updated_at: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "listings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      ensure_sniper_feed_sources: {
        Args: { p_keys: string[] }
        Returns: undefined
      }
      erase_community_content: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      expense_audit_values: {
        Args: {
          p_expense: Omit<
            Database["public"]["Tables"]["expenses"]["Row"],
            Database["public"]["Tables"]["expenses"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      expense_recurring_rule_audit_values: {
        Args: {
          p_rule: Omit<
            Database["public"]["Tables"]["expense_recurring_rules"]["Row"],
            Database["public"]["Tables"]["expense_recurring_rules"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      export_audit_snapshot: {
        Args: { p_filter?: Json; p_workspace_id: string }
        Returns: Json
      }
      fail_beta_lifecycle_operation: {
        Args: { p_lease_id: string; p_request_id: string }
        Returns: undefined
      }
      finalize_purchase_costing: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: Json
      }
      format_record_number: {
        Args: {
          p_minimum_digits: number
          p_prefix: string
          p_separator: string
          p_sequence: number
          p_year: number
        }
        Returns: string
      }
      get_label_admin_reference: {
        Args: { p_reference_id: number }
        Returns: Json
      }
      get_label_library_availability: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_label_reference: {
        Args: { p_brand_slug: string; p_label_slug: string }
        Returns: Json
      }
      get_number_settings: { Args: { p_workspace_id: string }; Returns: Json }
      get_purchase_sale_history: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: Json
      }
      get_purchase_sale_history_state: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: string
      }
      get_team_overview: { Args: { p_workspace_id: string }; Returns: Json }
      get_workspace_company_settings: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      get_workspace_shop_state: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      grant_customer_extra: {
        Args: {
          p_account: string
          p_actor: string
          p_expires: string
          p_kind: string
          p_note: string
          p_quantity: number
          p_request: string
        }
        Returns: undefined
      }
      guard_accountant_writes: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      has_purchase_recorded_sales: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: boolean
      }
      import_sniper_favorites: {
        Args: {
          p_expected_user_id: string
          p_items: Json
          p_workspace_id: string
        }
        Returns: number
      }
      inspect_beta_registration: {
        Args: { p_token_hash: string }
        Returns: Json
      }
      inspect_team_invitation: { Args: { p_token_hash: string }; Returns: Json }
      invite_team_user: {
        Args: {
          p_query: string
          p_role: string
          p_team_role_id: number
          p_user_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      is_catalog_product_media_path: {
        Args: { p_path: string; p_product_id: string; p_workspace_id: string }
        Returns: boolean
      }
      is_company_logo_path: {
        Args: { p_path: string; p_workspace_id: string }
        Returns: boolean
      }
      is_expense_document_path: {
        Args: { p_expense_id: string; p_path: string; p_workspace_id: string }
        Returns: boolean
      }
      is_platform_operator: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_purchase_document_path: {
        Args: { p_path: string; p_purchase_id: string; p_workspace_id: string }
        Returns: boolean
      }
      is_valid_gtin: { Args: { p_value: string }; Returns: boolean }
      is_workspace_admin: { Args: { ws_id: string }; Returns: boolean }
      is_workspace_member: { Args: { ws_id: string }; Returns: boolean }
      kleinanzeigen_begin_listing: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_expected_version: number
          p_fee: Json
          p_generation: number
          p_job_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_cache_transfer_source: {
        Args: {
          p_connection_id: string
          p_entry_id: string
          p_source: Json
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_check_listing: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_generation: number
          p_job_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_claim_listing: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_generation: number
          p_job_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_claim_sync: {
        Args: {
          p_connection_id: number
          p_generation: number
          p_run_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_complete_transfer_images: {
        Args: {
          p_expected_revision: number
          p_listing_id: string
          p_photos: Json
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_connect_account: {
        Args: {
          p_account_type: string
          p_can_publish?: boolean
          p_display_name: string
          p_external_account_id: string
          p_installation_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_create_transfer_draft: {
        Args: {
          p_content: Json
          p_request_id: string
          p_source_reference: Json
          p_target_connection_id: number
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_disconnect_account: {
        Args: { p_connection_id: number; p_workspace_id: string }
        Returns: Json
      }
      kleinanzeigen_enqueue_listing: {
        Args: {
          p_connection_id: number
          p_draft_id: string
          p_expected_revision: number
          p_photos: Json
          p_request_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_expire_listing_jobs: {
        Args: { p_connection_id: number; p_workspace_id: string }
        Returns: undefined
      }
      kleinanzeigen_extension_session: {
        Args: {
          p_connection_id: number
          p_generation?: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_fail_sync: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_error_code: string
          p_external_account_id: string
          p_generation: number
          p_run_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_find_listing_job: {
        Args: {
          p_connection_id: number
          p_draft_id: string
          p_expected_revision: number
          p_request_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_finish_listing: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_generation: number
          p_job_id: number
          p_result: Json
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_finish_sync: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_external_account_id: string
          p_generation: number
          p_quota: Json
          p_run_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_job_document: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["kleinanzeigen_publication_jobs"]["Row"],
            Database["public"]["Tables"]["kleinanzeigen_publication_jobs"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      kleinanzeigen_listing_job_photo: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_generation: number
          p_image_id: string
          p_job_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_local_transfer_source: {
        Args: {
          p_connection_id: string
          p_entry_id: string
          p_external_id: string
          p_generation?: number
          p_source?: Json
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_locked_listing: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_generation: number
          p_job_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: {
          absolute_expires_at: string | null
          claim_installation_hash: string | null
          claim_token_hash: string | null
          completed_at: string | null
          connection_id: number
          created_at: string
          draft_id: string
          draft_revision: number
          error_code: string | null
          external_account_id: string
          external_id: string | null
          grant_generation: number
          id: number
          immutable_snapshot: NonNullable<Json>
          lease_until: string | null
          provider_result: Json | null
          provider_state: string | null
          quota_position: number
          request_hash: string
          request_id: string
          requested_by: string
          started_at: string | null
          state: string
          updated_at: string
          verified_at: string | null
          version: number
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "kleinanzeigen_publication_jobs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      kleinanzeigen_locked_sync: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_external_account_id: string
          p_generation: number
          p_run_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: {
          accepted_pages: NonNullable<Json>
          claim_token_hash: string | null
          completed_at: string | null
          connection_id: number
          error_code: string | null
          grant_generation: number
          id: number
          lease_until: string
          next_cursor: string | null
          requested_at: string
          requested_by: string
          state: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "kleinanzeigen_sync_runs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      kleinanzeigen_maintain_connection: {
        Args: {
          p_connection_id: number
          p_external_account_id: string
          p_generation: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_prepare_listing_job: {
        Args: {
          p_connection_id: number
          p_draft_id: string
          p_expected_revision: number
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_quota_capacity: {
        Args: {
          p_connection_id: number
          p_excluded_job_id?: number
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_read_accounts: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      kleinanzeigen_read_draft_job: {
        Args: {
          p_connection_id: number
          p_draft_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_read_listing_job: {
        Args: {
          p_connection_id: number
          p_job_id: number
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_read_publications: {
        Args: {
          p_after_id?: number
          p_connection_id: number
          p_limit?: number
          p_search?: string
          p_snapshot_at?: string
          p_state?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_read_transfer_source: {
        Args: {
          p_external_id: string
          p_source_connection_id: string
          p_target_connection_id: number
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_request_sync: {
        Args: { p_connection_id: number; p_workspace_id: string }
        Returns: Json
      }
      kleinanzeigen_saved_listing_source: {
        Args: {
          p_body: Json
          p_external_account_id: string
          p_external_id: string
        }
        Returns: Json
      }
      kleinanzeigen_saved_publication_source: {
        Args: {
          p_connection_id: string
          p_external_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_store_form_schema: {
        Args: {
          p_connection_id: number
          p_external_account_id: string
          p_generation: number
          p_observed_at: string
          p_schema: Json
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_store_quota_observation: {
        Args: {
          p_connection_id: number
          p_excluded_job_id?: number
          p_generation: number
          p_quota: Json
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_store_sync_page: {
        Args: {
          p_claim_token: string
          p_connection_id: number
          p_cursor: string
          p_external_account_id: string
          p_generation: number
          p_items: Json
          p_next_cursor: string
          p_run_id: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_store_transfer_source: {
        Args: {
          p_connection_id: string
          p_entry_id: string
          p_mode: string
          p_source: Json
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      kleinanzeigen_update_draft: {
        Args: { p_content: Json; p_expected_revision: number; p_id: string }
        Returns: Json
      }
      kleinanzeigen_validate_draft_content: {
        Args: { p_content: Json }
        Returns: Json
      }
      kleinanzeigen_validate_transfer_source: {
        Args: { p_source: Json }
        Returns: Json
      }
      label_assert: {
        Args: { p_code: string; p_ok: boolean; p_path: string }
        Returns: undefined
      }
      label_assert_array: {
        Args: {
          p_max: number
          p_path: string
          p_unique?: boolean
          p_value: Json
        }
        Returns: undefined
      }
      label_assert_date: {
        Args: { p_path: string; p_value: Json }
        Returns: undefined
      }
      label_assert_integer: {
        Args: {
          p_max: number
          p_min: number
          p_nullable?: boolean
          p_path: string
          p_value: Json
        }
        Returns: undefined
      }
      label_assert_object: {
        Args: { p_keys: string[]; p_path: string; p_value: Json }
        Returns: undefined
      }
      label_assert_source_url: {
        Args: { p_path: string; p_value: Json }
        Returns: undefined
      }
      label_assert_text: {
        Args: { p_max: number; p_path: string; p_value: Json }
        Returns: undefined
      }
      label_begin_edit: {
        Args: { p_action: string; p_input: Json; p_request_id: string }
        Returns: Json
      }
      label_change_reference_archive: {
        Args: {
          p_archived: boolean
          p_expected_version: number
          p_reference_id: number
          p_request_id: string
        }
        Returns: Json
      }
      label_change_revision: {
        Args: {
          p_action: string
          p_expected_version: number
          p_input: Json
          p_request_id: string
          p_revision_id: number
        }
        Returns: Json
      }
      label_check_version: {
        Args: { p_actual: number; p_expected: number }
        Returns: undefined
      }
      label_draft_result: { Args: { p_revision_id: number }; Returns: Json }
      label_empty_content: { Args: Record<PropertyKey, never>; Returns: Json }
      label_finish_edit: {
        Args: {
          p_action: string
          p_input: Json
          p_reference_id?: number
          p_request_id: string
          p_result: Json
          p_revision_id?: number
        }
        Returns: Json
      }
      label_has_text: { Args: { p_text: string }; Returns: boolean }
      label_json_byte_size: { Args: { p_value: Json }; Returns: number }
      label_library_has_publication: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      label_make_editable: { Args: { p_reference_id: number }; Returns: number }
      label_publication_content: {
        Args: { p_revision_id: number }
        Returns: Json
      }
      label_reader_card: { Args: { p_reference_id: number }; Returns: Json }
      label_reference_is_published: {
        Args: { p_reference_id: number }
        Returns: boolean
      }
      label_strip_whitespace: { Args: { p_text: string }; Returns: string }
      label_validate_content: { Args: { p_content: Json }; Returns: Json }
      label_validate_draft: { Args: { p_input: Json }; Returns: Json }
      label_validate_read_filter: { Args: { p_filter: Json }; Returns: Json }
      list_business_events: {
        Args: {
          p_cursor_created_at: string
          p_cursor_id: string
          p_filter: Json
          p_page_size: number
          p_workspace_id: string
        }
        Returns: {
          actor_id: string
          changes: Json
          correlation_id: string
          created_at: string
          entity_id: string
          entity_type: string
          event_type: string
          id: string
          reason: string
          workspace_id: string
        }[]
      }
      list_entity_business_events: {
        Args: {
          p_cursor_created_at: string
          p_cursor_id: string
          p_entity_id: string
          p_entity_type: string
          p_page_size: number
          p_workspace_id: string
        }
        Returns: {
          actor_id: string
          changes: Json
          correlation_id: string
          created_at: string
          entity_id: string
          entity_type: string
          event_type: string
          id: string
          reason: string
          workspace_id: string
        }[]
      }
      list_label_admin_brands: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      list_label_admin_images: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      list_label_admin_references: {
        Args: { p_filter: Json; p_offset?: number }
        Returns: Json
      }
      list_label_reader_brands: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      list_label_references: {
        Args: { p_filter: Json; p_offset: number }
        Returns: Json
      }
      list_my_workspace_access: {
        Args: Record<PropertyKey, never>
        Returns: {
          access_status: string
          archived: boolean
          ends_at: string
          member_role: string
          owner_name: string
          permissions: string[]
          role_name: string
          server_time: string
          workspace_id: string
          workspace_name: string
        }[]
      }
      list_platform_beta_lifecycle: {
        Args: Record<PropertyKey, never>
        Returns: {
          application_id: string
          auth_user_id: string
          ended_at: string
          invitation_expires_at: string
          revoked_at: string
          workspace_id: string
        }[]
      }
      list_platform_user_recent_actions: {
        Args: { p_user_id: string }
        Returns: {
          created_at: string
          event_id: string
          event_type: string
        }[]
      }
      list_platform_user_usage: {
        Args: Record<PropertyKey, never>
        Returns: {
          application_status: string
          beta_ends_at: string
          beta_starts_at: string
          email: string
          full_name: string
          invitation_status: string
          is_platform_operator: boolean
          last_action_at: string
          last_sign_in_at: string
          license_status: string
          purchases_created_30_days: number
          registered_at: string
          sales_recorded_30_days: number
          user_id: string
          workspace_id: string
          workspace_name: string
        }[]
      }
      list_platform_users: {
        Args: Record<PropertyKey, never>
        Returns: {
          application_status: string
          beta_ends_at: string
          beta_starts_at: string
          email: string
          full_name: string
          invitation_status: string
          license_status: string
          registered_at: string
          user_id: string
          workspace_id: string
          workspace_name: string
        }[]
      }
      list_record_timeline: {
        Args: {
          p_cursor_created_at?: string
          p_cursor_id?: string
          p_cursor_kind?: string
          p_entity_id: string
          p_entity_type: string
          p_page_size?: number
          p_workspace_id: string
        }
        Returns: {
          actor_id: string
          actor_name: string
          body: string
          changes: Json
          correlation_id: string
          created_at: string
          event_type: string
          id: string
          kind: string
          reason: string
        }[]
      }
      list_size_references: { Args: { p_admin?: boolean }; Returns: Json }
      list_team_notifications: {
        Args: Record<PropertyKey, never>
        Returns: {
          category: string
          connection_id: string
          conversation_id: string
          created_at: string
          feedback_id: string
          id: number
          item_image_url: string
          marketplace: string
          read: boolean
          title: string
          workspace_id: string
        }[]
      }
      list_used_sale_platforms: {
        Args: { p_workspace_id: string }
        Returns: string[]
      }
      listing_ai_month_usage: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      listing_ai_purchased_credit_balance: {
        Args: { p_actor: string }
        Returns: number
      }
      lock_sniper_feed_changes: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      lock_workspace_shop: {
        Args: { p_workspace_id: string }
        Returns: undefined
      }
      marketplace_accept_imported_listing_price: {
        Args: {
          p_connection_id: string
          p_external_id: string
          p_observed_at: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_accept_relisting_import: {
        Args: {
          p_connection_id: string
          p_external_id: string
          p_observed_at: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_account_action_authorized: {
        Args: {
          p_action: Omit<
            Database["public"]["Tables"]["marketplace_account_actions"]["Row"],
            Database["public"]["Tables"]["marketplace_account_actions"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      marketplace_account_action_auto_reconcile: {
        Args: {
          p_action: Omit<
            Database["public"]["Tables"]["marketplace_account_actions"]["Row"],
            Database["public"]["Tables"]["marketplace_account_actions"]["ComputedFields"]
          >
        }
        Returns: undefined
      }
      marketplace_account_action_begin_write: {
        Args: {
          p_action_id: string
          p_claim_token: string
          p_runner_id: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: boolean
      }
      marketplace_account_action_cancel: {
        Args: {
          p_action_id: string
          p_connection_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_account_action_check: {
        Args: {
          p_action_id: string
          p_claim_token: string
          p_renew?: boolean
          p_runner_id: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: Json
      }
      marketplace_account_action_claim: {
        Args: {
          p_runner_id: string
          p_target_id: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: Json
      }
      marketplace_account_action_enqueue: {
        Args: {
          p_connection_id: string
          p_kind: string
          p_payload: Json
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_account_action_find: {
        Args: {
          p_connection_id: string
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_account_action_finish: {
        Args: {
          p_action_id: string
          p_claim_token: string
          p_error_code?: string
          p_result?: Json
          p_runner_id: string
          p_state: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: boolean
      }
      marketplace_account_action_prepare_photos: {
        Args: {
          p_action_id: string
          p_claim_token: string
          p_photo_urls: Json
          p_runner_id: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: boolean
      }
      marketplace_account_action_public: {
        Args: {
          p_action: Omit<
            Database["public"]["Tables"]["marketplace_account_actions"]["Row"],
            Database["public"]["Tables"]["marketplace_account_actions"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      marketplace_account_action_read: {
        Args: {
          p_action_id: string
          p_connection_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_account_action_reconcile: {
        Args: {
          p_action_id: string
          p_connection_id: string
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_account_action_retry: {
        Args: {
          p_action_id: string
          p_claim_token: string
          p_error_code: string
          p_runner_id: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: boolean
      }
      marketplace_account_action_self_guarded: {
        Args: { p_kind: string }
        Returns: boolean
      }
      marketplace_account_action_target: {
        Args: {
          p_action: Omit<
            Database["public"]["Tables"]["marketplace_account_actions"]["Row"],
            Database["public"]["Tables"]["marketplace_account_actions"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      marketplace_account_action_user_authorized: {
        Args: { p_user_id: string; p_workspace_id: string }
        Returns: boolean
      }
      marketplace_account_actions_purge_history: {
        Args: { p_limit?: number }
        Returns: number
      }
      marketplace_account_actions_read: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_account_actions_recover: {
        Args: { p_worker_epoch: number; p_worker_id: string }
        Returns: number
      }
      marketplace_account_ban_apply: {
        Args: { p_ban: Json; p_connection_id: string; p_observed_at: string }
        Returns: undefined
      }
      marketplace_account_owner: {
        Args: { p_workspace_id: string }
        Returns: string
      }
      marketplace_apply_listing_crops: {
        Args: {
          p_entry_id: string
          p_replacements: Json
          p_source: Omit<
            Database["public"]["Tables"]["marketplace_listing_photo_sources"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_photo_sources"]["ComputedFields"]
          >
        }
        Returns: undefined
      }
      marketplace_apply_listing_state_read: {
        Args: {
          p_action: Omit<
            Database["public"]["Tables"]["marketplace_account_actions"]["Row"],
            Database["public"]["Tables"]["marketplace_account_actions"]["ComputedFields"]
          >
          p_verified_at: string
        }
        Returns: undefined
      }
      marketplace_apply_notification_preferences: {
        Args: {
          p_connection_id: string
          p_preferences: Json
          p_section: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_apply_vinted_automation: {
        Args: {
          p_automation?: string
          p_connection_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_apply_vinted_import: {
        Args: {
          p_connection_id: string
          p_session_id: string
          p_snapshot: Json
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_apply_vinted_listing_category_redirects: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      marketplace_apply_vinted_sync_import: {
        Args: {
          p_operation_id: string
          p_runner_id: string
          p_session_id: string
          p_snapshot: Json
          p_worker_epoch: number
        }
        Returns: Json
      }
      marketplace_approve_listings: {
        Args: {
          p_connection_id: string
          p_expected_external_account_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_approve_local_extension: {
        Args: {
          p_connection_id: string
          p_expected_external_account_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_approve_local_inbox: {
        Args: {
          p_connection_id: string
          p_expected_external_account_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_approve_local_messaging: {
        Args: {
          p_connection_id: string
          p_expected_external_account_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_automated_negotiation_authorized: {
        Args: {
          p_account_id: string
          p_authorization_version: number
          p_connection_id: string
          p_grant_generation: number
          p_mode: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_bind_relisting_entry: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: string
      }
      marketplace_bind_verified_cloud_message_transport: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: undefined
      }
      marketplace_browser_capacity_report: {
        Args: {
          p_capacity: number
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: boolean
      }
      marketplace_browser_confirm_account: {
        Args: {
          p_connection_id: string
          p_external_account_id: string
          p_session_id: string
          p_user_id: string
          p_username: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_browser_dialog_presence: {
        Args: {
          p_connected: boolean
          p_connection_id: string
          p_dialog_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_browser_effective_capacity: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      marketplace_browser_job_eligible: {
        Args: { p_job_id: string; p_kind: string }
        Returns: boolean
      }
      marketplace_browser_job_reads_directly: {
        Args: {
          p_connection_id: string
          p_job_id: string
          p_kind: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_browser_job_ready: {
        Args: { p_job_id: string; p_kind: string }
        Returns: boolean
      }
      marketplace_browser_next_work: {
        Args: { p_enabled_kinds?: string[]; p_include_scheduled?: boolean }
        Returns: Json
      }
      marketplace_browser_prepare_work: {
        Args: {
          p_include_scheduled: boolean
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: undefined
      }
      marketplace_browser_queue_entries: {
        Args: Record<PropertyKey, never>
        Returns: {
          connection_id: string
          created_at: string
          is_user: boolean
          is_write: boolean
          job_id: string
          kind: string
          queue_order: number
          resource_key: string
          state: string
          workspace_id: string
        }[]
      }
      marketplace_browser_session_bind_worker: {
        Args: {
          p_session_id: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: boolean
      }
      marketplace_browser_session_check: {
        Args: {
          p_connection_id: string
          p_session_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_browser_session_request_chrome: {
        Args: {
          p_session_id: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: string
      }
      marketplace_browser_session_reserve: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_browser_slot_status: {
        Args: {
          p_connection_id: string
          p_reads_directly?: boolean
          p_workspace_id: string
        }
        Returns: string
      }
      marketplace_browser_work_claim: {
        Args: {
          p_enabled_kinds?: string[]
          p_include_scheduled?: boolean
          p_runner_id: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: Json
      }
      marketplace_browser_write_waits_for: {
        Args: {
          p_job_id: string
          p_kind: string
          p_previous_job_id: string
          p_previous_kind: string
          p_previous_state: string
        }
        Returns: boolean
      }
      marketplace_cache_listing_content: {
        Args: {
          p_connection_id: string
          p_content: Json
          p_entry_id: string
          p_external_id: string
          p_photo_urls?: string[]
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_cache_listing_text: {
        Args: {
          p_confirmed?: boolean
          p_connection_id: string
          p_entry_id: string
          p_external_id: string
          p_price?: number
          p_text: string
          p_title?: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_cache_profile_about: {
        Args: {
          p_about: string
          p_account_id: string
          p_connection_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_can_manage: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      marketplace_can_manage_cloud: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      marketplace_cancel_listing_job: {
        Args: { p_expected_version: number; p_job_id: string }
        Returns: Json
      }
      marketplace_cloud_actor_limit_reached: {
        Args: { p_actor: string; p_workspace_id: string }
        Returns: boolean
      }
      marketplace_cloud_favorite_begin: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_event_id: string
          p_offer_price_cents?: number
          p_original_price_cents?: number
          p_phase: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_favorite_check: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_event_id: string
          p_phase: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_favorite_claim: {
        Args: {
          p_runner_id: string
          p_target_id?: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: Json
      }
      marketplace_cloud_favorite_event_authorized: {
        Args: {
          p_event: Omit<
            Database["public"]["Tables"]["marketplace_favorite_message_events"]["Row"],
            Database["public"]["Tables"]["marketplace_favorite_message_events"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      marketplace_cloud_favorite_event_user: {
        Args: {
          p_event: Omit<
            Database["public"]["Tables"]["marketplace_favorite_message_events"]["Row"],
            Database["public"]["Tables"]["marketplace_favorite_message_events"]["ComputedFields"]
          >
        }
        Returns: string
      }
      marketplace_cloud_favorite_finish: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_conversation_id?: string
          p_error_code?: string
          p_event_id: string
          p_external_id?: string
          p_outcome: string
          p_phase: string
          p_transaction_id?: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_favorite_settings_valid: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: boolean
      }
      marketplace_cloud_ip_capacity: {
        Args: { p_owner: string }
        Returns: number
      }
      marketplace_cloud_ip_limit_reached: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      marketplace_cloud_ip_load: {
        Args: { p_ip_id: number; p_owner: string }
        Returns: number
      }
      marketplace_cloud_ip_purchase: {
        Args: {
          p_action: string
          p_attempt_id: string
          p_connection_id: string
          p_display_name: string
          p_order_id: string
          p_price_cents: number
          p_request_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_listing_begin: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_job_id: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_listing_check: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_job_id: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_listing_claim: {
        Args: {
          p_runner_id: string
          p_target_id?: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: Json
      }
      marketplace_cloud_listing_finish: {
        Args: {
          p_can_continue?: boolean
          p_claim_token: string
          p_connection_id: string
          p_is_retryable?: boolean
          p_job_id: string
          p_result: Json
          p_stage?: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_message_begin: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_message_id: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_message_check: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_message_id: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_message_claim: {
        Args: {
          p_runner_id: string
          p_target_id?: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: Json
      }
      marketplace_cloud_message_finish: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_error_code?: string
          p_external_message_id?: string
          p_message_id: string
          p_outcome: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_message_permission_valid: {
        Args: {
          p_connection_id: string
          p_user_id: string
          p_version?: number
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_cloud_move: {
        Args: {
          p_network_id: string
          p_profile_id: string
          p_setup_id: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: Json
      }
      marketplace_cloud_negotiation_begin: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_job_id: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_negotiation_check: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_job_id: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_negotiation_claim: {
        Args: {
          p_runner_id: string
          p_target_id?: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: Json
      }
      marketplace_cloud_negotiation_finish: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_error_code?: string
          p_external_id?: string
          p_job_id: string
          p_outcome: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_network_valid: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: boolean
      }
      marketplace_cloud_setup_begin: {
        Args: {
          p_connection_id: string
          p_display_name: string
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_setup_cancel: {
        Args: { p_setup_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_cloud_setup_presence: {
        Args: {
          p_connected: boolean
          p_dialog_id: string
          p_setup_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_setup_public: {
        Args: {
          p_setup: Omit<
            Database["public"]["Tables"]["marketplace_cloud_setups"]["Row"],
            Database["public"]["Tables"]["marketplace_cloud_setups"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      marketplace_cloud_setup_read: {
        Args: { p_setup_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_cloud_setup_resume: {
        Args: {
          p_connection_id: string
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_setup_session_check: {
        Args: {
          p_session_id: string
          p_setup_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_setup_session_reserve: {
        Args: { p_setup_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_cloud_setup_update: {
        Args: {
          p_action: string
          p_external_account_id?: string
          p_profile_id?: string
          p_setup_id: string
          p_user_id: string
          p_username?: string
          p_worker_epoch: number
          p_worker_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_cloud_write_available: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: boolean
      }
      marketplace_commit_listing_image: {
        Args: {
          p_draft_id: string
          p_expected_revision: number
          p_image_id: string
          p_is_crop?: boolean
          p_replace_image_id?: string
        }
        Returns: Json
      }
      marketplace_confirm_imported_messages: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_workspace_id: string
        }
        Returns: number
      }
      marketplace_confirm_listing_edit_photos: {
        Args: {
          p_account_id: string
          p_base: string[]
          p_connection_id: string
          p_content: Json
          p_desired: string[]
          p_entry_id: string
          p_external_id: string
          p_photo_urls: string[]
          p_replacements: Json
          p_user_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_confirmed_publication_time: {
        Args: {
          p_connection_id: string
          p_external_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      marketplace_connection_ip_ids: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: number[]
      }
      marketplace_conversation_offer_context: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_conversation_offer_pending: {
        Args: {
          p_buyer_id: string
          p_connection_id: string
          p_conversation_id: string
          p_ignore_job_id?: string
          p_item_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_conversation_read_version: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      marketplace_create_confirmed_listing_entry: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: string
      }
      marketplace_create_connection: {
        Args: { p_display_name: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_create_listing_draft: {
        Args: {
          p_connection_id: string
          p_content: Json
          p_inventory_item_id?: string
          p_request_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_create_relisting_draft: {
        Args: {
          p_connection_id: string
          p_content: Json
          p_external_id: string
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_delete_listing_draft: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_delete_listing_template: {
        Args: {
          p_expected_revision: number
          p_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_discard_listing_image: {
        Args: { p_image_id: string }
        Returns: string
      }
      marketplace_discard_uncertain_listing_draft: {
        Args: {
          p_expected_job_version: number
          p_expected_revision: number
          p_id: string
          p_job_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_drop_photo_option_image: {
        Args: { p_image_id: string; p_options: Json }
        Returns: Json
      }
      marketplace_edit_relisting_plan: {
        Args: {
          p_editing: boolean
          p_expected_version: number
          p_job_id: string
        }
        Returns: Json
      }
      marketplace_enqueue_conversation_offer: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_item_id: string
          p_original_price_cents: number
          p_price_cents: number
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_enqueue_listing: {
        Args: {
          p_action: string
          p_ai_photo: boolean
          p_draft_id: string
          p_expected_revision: number
          p_late_policy?: string
          p_request_id: string
          p_scheduled_at?: string
          p_time_zone?: string
        }
        Returns: Json
      }
      marketplace_enqueue_listing_internal: {
        Args: {
          p_action: string
          p_ai_photo: boolean
          p_draft_id: string
          p_expected_revision: number
          p_late_policy?: string
          p_relist_delay_seconds?: number
          p_replaces_job_id?: number
          p_replaces_version?: number
          p_request_id: string
          p_scheduled_at?: string
          p_time_zone?: string
        }
        Returns: Json
      }
      marketplace_enqueue_local_message: {
        Args: {
          p_attachment?: Json
          p_connection_id: string
          p_conversation_id: string
          p_request_id: string
          p_text: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_enqueue_message: {
        Args: {
          p_attachment?: Json
          p_connection_id: string
          p_conversation_id: string
          p_request_id: string
          p_text: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_enqueue_negotiation: {
        Args: {
          p_action: string
          p_connection_id: string
          p_conversation_id: string
          p_message_id: string
          p_price_cents?: number
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_enqueue_relisting: {
        Args: {
          p_ai_photo: boolean
          p_delay_seconds?: number
          p_draft_id: string
          p_expected_revision: number
          p_replaces_job_id?: string
          p_replaces_version?: number
          p_request_id: string
          p_scheduled_at?: string
          p_time_zone?: string
        }
        Returns: Json
      }
      marketplace_expire_cloud_listing_attempts: {
        Args: { p_workspace_id?: string }
        Returns: undefined
      }
      marketplace_expire_waiting_favorites: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      marketplace_favorite_account_selection_valid: {
        Args: { p_config: Json }
        Returns: boolean
      }
      marketplace_favorite_message_config_valid: {
        Args: { p_config: Json }
        Returns: boolean
      }
      marketplace_favorite_message_text: {
        Args: { p_at: string; p_config: Json; p_price: number; p_seed: string }
        Returns: string
      }
      marketplace_favorite_offer_price: {
        Args: { p_offer: Json; p_original_price_cents: number }
        Returns: number
      }
      marketplace_feedback_item_image: {
        Args: {
          p_connection_id: string
          p_feedback_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      marketplace_feedback_occurred_at: {
        Args: { p_value: string }
        Returns: string
      }
      marketplace_finalize_favorite_import: {
        Args: {
          p_connection_id: string
          p_observed_at: string
          p_publications_success: boolean
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_import_local_favorites: {
        Args: {
          p_connection_id: string
          p_events: Json
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_import_local_inbox: {
        Args: {
          p_batch: Json
          p_connection_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_import_local_native_favorites: {
        Args: {
          p_connection_id: string
          p_events: Json
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_ingest_local_extension: {
        Args: {
          p_connection_id: string
          p_snapshot?: Json
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_keep_photo_option_images: {
        Args: { p_image_ids: string[]; p_options: Json }
        Returns: Json
      }
      marketplace_known_favorite_count: {
        Args: { p_body: Json }
        Returns: number
      }
      marketplace_known_metric_count: {
        Args: { p_body: Json; p_metric: string }
        Returns: number
      }
      marketplace_list_connections: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      marketplace_list_listing_drafts: {
        Args: {
          p_cursor?: Json
          p_limit?: number
          p_query?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_list_listing_drafts_scoped: {
        Args: {
          p_connection_id: string
          p_cursor: Json
          p_limit: number
          p_query: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_list_listing_templates: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      marketplace_listing_content_valid: {
        Args: { p_content: Json }
        Returns: boolean
      }
      marketplace_listing_draft_document: {
        Args: {
          p_draft: Omit<
            Database["public"]["Tables"]["marketplace_listing_drafts"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_drafts"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      marketplace_listing_edit_photos: {
        Args: {
          p_account_id: string
          p_base: string[]
          p_connection_id: string
          p_desired: string[]
          p_entry_id: string
          p_external_id: string
          p_live_urls?: string[]
          p_replacements: Json
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_listing_favorite_rules: {
        Args: {
          p_connection_id: string
          p_external_account_id: string
          p_workspace_id: string
        }
        Returns: {
          config: Json
          enabled: boolean
        }[]
      }
      marketplace_listing_finish_job: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
          p_result: Json
        }
        Returns: Json
      }
      marketplace_listing_job_blocker: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: string
      }
      marketplace_listing_job_document: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      marketplace_listing_job_draft_document: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      marketplace_listing_job_timing: {
        Args: { p_late_policy: string; p_now: string; p_scheduled_at: string }
        Returns: string
      }
      marketplace_listing_job_valid: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      marketplace_listing_next_step_timing: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
          p_now: string
        }
        Returns: string
      }
      marketplace_listing_permission_valid: {
        Args: { p_permission_id: number; p_user_id: string; p_version?: number }
        Returns: boolean
      }
      marketplace_listing_photo_adjustment_valid: {
        Args: { p_adjustment: Json }
        Returns: boolean
      }
      marketplace_listing_photo_key: {
        Args: { p_url: string }
        Returns: string
      }
      marketplace_listing_photo_masks_accessible: {
        Args: { p_options: Json; p_workspace_id: string }
        Returns: boolean
      }
      marketplace_listing_photo_options_valid: {
        Args: { p_image_ids: number[]; p_options: Json }
        Returns: boolean
      }
      marketplace_listing_photo_urls: {
        Args: { p_urls: string[] }
        Returns: string[]
      }
      marketplace_listing_source_options: {
        Args: {
          p_source: Omit<
            Database["public"]["Tables"]["marketplace_listing_photo_sources"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_photo_sources"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      marketplace_listing_statistics_previous_end: {
        Args: { p_at: string; p_length: string; p_zone: string }
        Returns: string
      }
      marketplace_listing_template_document: {
        Args: {
          p_template: Omit<
            Database["public"]["Tables"]["marketplace_listing_templates"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_templates"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      marketplace_local_extension_user_valid: {
        Args: { p_user_id: string }
        Returns: boolean
      }
      marketplace_local_favorite_claim:
        | {
            Args: {
              p_connection_id: string
              p_token_hash: string
              p_workspace_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_connection_id: string
              p_offer_supported: boolean
              p_token_hash: string
              p_workspace_id: string
            }
            Returns: Json
          }
      marketplace_local_favorite_event_authorized: {
        Args: {
          p_event: Omit<
            Database["public"]["Tables"]["marketplace_favorite_message_events"]["Row"],
            Database["public"]["Tables"]["marketplace_favorite_message_events"]["ComputedFields"]
          >
          p_grant: Omit<
            Database["public"]["Tables"]["marketplace_local_extension_grants"]["Row"],
            Database["public"]["Tables"]["marketplace_local_extension_grants"]["ComputedFields"]
          >
          p_settings: Omit<
            Database["public"]["Tables"]["marketplace_favorite_message_settings"]["Row"],
            Database["public"]["Tables"]["marketplace_favorite_message_settings"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      marketplace_local_favorite_finish: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_error_code?: string
          p_event_id: string
          p_external_message_id?: string
          p_outcome: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_favorite_message_sent: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_conversation_id: string
          p_event_id: string
          p_external_message_id: string
          p_token_hash: string
          p_transaction_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_favorite_offer_finish: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_error_code?: string
          p_event_id: string
          p_external_offer_id?: string
          p_outcome: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_favorite_offer_start: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_event_id: string
          p_offer_price_cents: number
          p_original_price_cents: number
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_favorite_start: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_event_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_favorites_state: {
        Args: {
          p_connection_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_inbox_detail_import: {
        Args: {
          p_batch: Json
          p_connection_id: string
          p_conversation_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_inbox_detail_state: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_inbox_state: {
        Args: {
          p_connection_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_message_authorized: {
        Args: {
          p_connection_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: {
          approved_by: string
          connection_id: string
          expires_at: string
          external_account_id: string
          grant_generation: number
          id: number
          inbox_next_page: number
          last_seen_at: string | null
          messages_read: boolean
          messages_send: boolean
          revoked_at: string | null
          token_hash: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_local_extension_grants"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      marketplace_local_message_claim: {
        Args: {
          p_connection_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_message_expire_leases: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: undefined
      }
      marketplace_local_message_finish: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_error_code?: string
          p_external_message_id?: string
          p_message_id: string
          p_outcome: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_message_public: {
        Args: {
          p_message: Omit<
            Database["public"]["Tables"]["marketplace_local_message_outbox"]["Row"],
            Database["public"]["Tables"]["marketplace_local_message_outbox"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      marketplace_local_message_start: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_message_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_negotiation_begin: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_job_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_negotiation_check: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_job_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_negotiation_claim: {
        Args: {
          p_connection_id: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_local_negotiation_finish: {
        Args: {
          p_claim_token: string
          p_connection_id: string
          p_error_code?: string
          p_external_id?: string
          p_job_id: string
          p_outcome: string
          p_token_hash: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_lock_listing_draft: {
        Args: { p_id: string }
        Returns: {
          connection_id: string | null
          content: NonNullable<Json>
          created_at: string
          created_by: string
          deleted_at: string | null
          id: number
          image_ids: number[]
          inventory_item_id: string | null
          photo_options: NonNullable<Json>
          relist_deleted_account_id: string | null
          relist_deleted_at: string | null
          relist_external_id: string | null
          request_id: string
          revision: number
          updated_at: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_listing_drafts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      marketplace_lock_listing_edit_source: {
        Args: {
          p_connection_id: string
          p_entry_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: {
          connection_id: string
          created_at: string
          current_images: Json | null
          current_provider_urls: string[] | null
          draft_id: number
          external_account_id: string
          external_id: string
          id: number
          images: NonNullable<Json>
          saved_draft_revision: number | null
          saved_photo_options: Json | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "marketplace_listing_photo_sources"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      marketplace_lock_listing_workspace: {
        Args: { p_workspace_id: string }
        Returns: undefined
      }
      marketplace_mark_banned_entry_reposted: {
        Args: {
          p_connection_id: string
          p_entry_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_mark_conversation_read: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_observed_at?: string
          p_read_version: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_mark_favorite_notifications: {
        Args: {
          p_clear?: boolean
          p_notification_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_mark_feedback_notifications: {
        Args: {
          p_clear?: boolean
          p_notification_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_mark_message_notifications: {
        Args: {
          p_clear?: boolean
          p_notification_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_native_favorites_read_enabled: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: boolean
      }
      marketplace_negotiation_authorized: {
        Args: {
          p_account_id: string
          p_authorization_version: number
          p_connection_id: string
          p_grant_generation: number
          p_mode: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_negotiation_config_valid: {
        Args: { p_config: Json }
        Returns: boolean
      }
      marketplace_negotiation_default_config: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      marketplace_negotiation_discount_valid: {
        Args: { p_discount: Json }
        Returns: boolean
      }
      marketplace_negotiation_finish_job: {
        Args: {
          p_error_code: string
          p_external_id: string
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_negotiation_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_negotiation_jobs"]["ComputedFields"]
          >
          p_outcome: string
        }
        Returns: Json
      }
      marketplace_negotiation_job_valid: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_negotiation_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_negotiation_jobs"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      marketplace_negotiation_minimum_price: {
        Args: { p_config: Json; p_original: number }
        Returns: number
      }
      marketplace_negotiation_offer_valid: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_offer: Json
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_negotiation_plan: {
        Args: {
          p_action: string
          p_event: string
          p_message_id: string
          p_offer: Json
          p_price: number
          p_settings: Omit<
            Database["public"]["Tables"]["marketplace_negotiation_settings"]["Row"],
            Database["public"]["Tables"]["marketplace_negotiation_settings"]["ComputedFields"]
          >
          p_source_key: string
          p_thread: Omit<
            Database["public"]["Tables"]["marketplace_negotiation_threads"]["Row"],
            Database["public"]["Tables"]["marketplace_negotiation_threads"]["ComputedFields"]
          >
        }
        Returns: undefined
      }
      marketplace_next_sync_due_at: {
        Args: {
          p_base_interval_minutes: number
          p_connection_id: string
          p_now?: string
          p_workspace_id: string
        }
        Returns: string
      }
      marketplace_notification_categories: {
        Args: { p_categories: Json; p_enabled: boolean }
        Returns: Json
      }
      marketplace_notification_category: {
        Args: { p_kind: string }
        Returns: string
      }
      marketplace_notification_enabled: {
        Args: {
          p_category: string
          p_connection_id: string
          p_occurred_at?: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_notification_kind_valid: {
        Args: { p_external_id: string; p_kind: string }
        Returns: boolean
      }
      marketplace_notification_title: {
        Args: { p_kind: string }
        Returns: string
      }
      marketplace_pending_publications: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_prepare_favorite_import: {
        Args: {
          p_connection_id: string
          p_observed_at: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_prepare_favorite_message: {
        Args: {
          p_at: string
          p_config: Json
          p_event: Omit<
            Database["public"]["Tables"]["marketplace_favorite_message_events"]["Row"],
            Database["public"]["Tables"]["marketplace_favorite_message_events"]["ComputedFields"]
          >
          p_publication: Json
        }
        Returns: {
          error_code: string
          message_offer_base_price_cents: number
          message_text: string
          offer_config: Json
        }[]
      }
      marketplace_proxy_admin: {
        Args: { p_action: string; p_actor: string; p_args: Json }
        Returns: Json
      }
      marketplace_proxy_movable: {
        Args: {
          p_setup: Omit<
            Database["public"]["Tables"]["marketplace_cloud_setups"]["Row"],
            Database["public"]["Tables"]["marketplace_cloud_setups"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      marketplace_proxy_progress: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      marketplace_publication_age_sort_at: {
        Args: { p_age: Json; p_observed_at: string }
        Returns: string
      }
      marketplace_publication_time_valid: {
        Args: { p_observed_at: string; p_time: string }
        Returns: boolean
      }
      marketplace_publication_versions:
        | {
            Args: {
              p_connection_id: string
              p_session_id: string
              p_workspace_id: string
            }
            Returns: {
              body: Json
              external_id: string
              flipbase_published_at: string
            }[]
          }
        | {
            Args: {
              p_connection_id: string
              p_offset: number
              p_session_id: string
              p_workspace_id: string
            }
            Returns: {
              body: Json
              external_id: string
              flipbase_published_at: string
            }[]
          }
      marketplace_read_action_overview: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_conversation_offer: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_favorite_chat_draft: {
        Args: { p_notification_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_favorite_messages: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_favorite_notification_settings: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_favorite_notifications: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_favorite_push_target: {
        Args: { p_event_id: string; p_workspace_id: string }
        Returns: string
      }
      marketplace_read_feedback_notifications: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_listing_draft: { Args: { p_id: string }; Returns: Json }
      marketplace_read_listing_favorite_discount: {
        Args: {
          p_connection_id: string
          p_item_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_listing_jobs: {
        Args: { p_draft_id?: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_listing_metric_changes: {
        Args: {
          p_connection_id: string
          p_period_minutes?: number
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_listing_permission: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_listing_photo_sources: {
        Args: {
          p_connection_id: string
          p_external_ids: string[]
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_listing_statistics_overview: {
        Args: {
          p_connection_id?: string
          p_period: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_local_extension: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_local_messages: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_message_notification_settings: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_message_notifications: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_message_permission: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_messages: {
        Args: {
          p_connection_id: string
          p_conversation_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_negotiation: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_page: {
        Args: {
          p_connection_id: string
          p_cursor?: string
          p_kind: string
          p_parent_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_relisting_plans: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_snapshot: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_sync_schedule: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_vinted_automation: {
        Args: {
          p_automation: string
          p_include_history?: boolean
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_vinted_list: {
        Args: {
          p_connection_id?: string
          p_cursor?: string
          p_entry_id?: string
          p_filter?: string
          p_include_banned?: boolean
          p_kind: string
          p_oldest_first?: boolean
          p_query?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_read_vinted_notification_preferences: {
        Args: { p_section: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_vinted_relisting_plans: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      marketplace_read_wallet_balances: {
        Args: { p_connection_ids: string[]; p_workspace_ids: string[] }
        Returns: {
          available_cents: number
          connection_id: string
          currency: string
          observed_at: string
          payout_allowed: boolean
          pending_cents: number
        }[]
      }
      marketplace_reconcile_existing_publication: {
        Args: {
          p_expected_version: number
          p_external_id?: string
          p_job_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_record_cloud_write_failure: {
        Args: {
          p_authorization_version: number
          p_connection_id: string
          p_error_code: string
          p_external_account_id: string
          p_session_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_record_favorite_events: {
        Args: {
          p_connection_id: string
          p_events: Json
          p_execution_mode: string
          p_external_account_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_record_message_event_batch: {
        Args: {
          p_batch: Json
          p_connection_id: string
          p_external_account_id: string
          p_workspace_id: string
        }
        Returns: number
      }
      marketplace_record_native_favorite_notifications: {
        Args: {
          p_connection_id: string
          p_events: Json
          p_external_account_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_release_uncertain_listing_draft: {
        Args: {
          p_expected_job_version: number
          p_expected_revision: number
          p_id: string
          p_job_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_relink_relisting_entry: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: string
      }
      marketplace_relisting_import_allowed: {
        Args: {
          p_connection_id: string
          p_external_id: string
          p_pruning?: boolean
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_relisting_job_is_latest: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      marketplace_remember_listing_photo_source: {
        Args: {
          p_external_id: string
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: undefined
      }
      marketplace_rename_connection: {
        Args: {
          p_connection_id: string
          p_display_name: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_reorder_connections: {
        Args: { p_connection_ids: string[]; p_workspace_id: string }
        Returns: Json
      }
      marketplace_replace_planned_listing: {
        Args: {
          p_action: string
          p_ai_photo: boolean
          p_expected_revision: number
          p_expected_version: number
          p_job_id: string
          p_late_policy?: string
          p_request_id: string
          p_scheduled_at: string
          p_time_zone: string
        }
        Returns: Json
      }
      marketplace_request_relisting_import: {
        Args: {
          p_job: Omit<
            Database["public"]["Tables"]["marketplace_listing_jobs"]["Row"],
            Database["public"]["Tables"]["marketplace_listing_jobs"]["ComputedFields"]
          >
        }
        Returns: undefined
      }
      marketplace_reschedule_listing: {
        Args: {
          p_expected_revision: number
          p_expected_version: number
          p_job_id: string
          p_late_policy?: string
          p_request_id: string
          p_scheduled_at: string
          p_time_zone: string
        }
        Returns: Json
      }
      marketplace_reserve_listing_edit_image: {
        Args: {
          p_byte_size: number
          p_connection_id: string
          p_crop?: Json
          p_entry_id: string
          p_file_name: string
          p_look?: Json
          p_mime_type: string
          p_original_image_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_reserve_listing_image: {
        Args: {
          p_byte_size: number
          p_draft_id: string
          p_file_name: string
          p_mime_type: string
        }
        Returns: Json
      }
      marketplace_retry_local_message: {
        Args: {
          p_confirmed_unknown?: boolean
          p_connection_id: string
          p_conversation_id: string
          p_message_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_retry_message: {
        Args: {
          p_confirmed_unknown?: boolean
          p_connection_id: string
          p_conversation_id: string
          p_message_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_revoke_listings: {
        Args: {
          p_authorization_version: number
          p_connection_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_revoke_local_extension: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_save_favorite_messages: {
        Args: {
          p_config: Json
          p_connection_id: string
          p_enabled: boolean
          p_expected_version: number
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_save_listing_draft: {
        Args: {
          p_connection_id: string
          p_content: Json
          p_expected_revision: number
          p_id: string
        }
        Returns: Json
      }
      marketplace_save_listing_favorite_discount: {
        Args: {
          p_connection_id: string
          p_discount_percent?: number
          p_item_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_save_listing_template: {
        Args: {
          p_expected_revision: number
          p_fields: Json
          p_id: string
          p_name: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_save_negotiation: {
        Args: {
          p_config: Json
          p_connection_id: string
          p_enabled: boolean
          p_expected_version: number
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_save_settings: {
        Args: {
          p_ebay: boolean
          p_kleinanzeigen: boolean
          p_only_if_absent?: boolean
          p_vinted: boolean
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_save_vinted_automation: {
        Args: {
          p_automation: string
          p_config: Json
          p_enabled: boolean
          p_expected_version: number
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_save_vinted_category_fields: {
        Args: {
          p_connection_id: string
          p_external_account_id: string
          p_fields: Json
          p_observed_at: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      marketplace_save_vinted_listing_brands: {
        Args: { p_brands: Json; p_observed_at: string }
        Returns: number
      }
      marketplace_save_vinted_listing_categories: {
        Args: { p_categories: Json; p_observed_at: string }
        Returns: number
      }
      marketplace_save_vinted_listing_category_fields: {
        Args: { p_category_id: number; p_fields: Json; p_observed_at: string }
        Returns: boolean
      }
      marketplace_save_vinted_listing_options: {
        Args: { p_field_code: string; p_options: Json }
        Returns: number
      }
      marketplace_save_vinted_selling_tree: {
        Args: {
          p_categories: Json
          p_connection_id: string
          p_external_account_id: string
          p_observed_at: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_save_vinted_wallet_balance: {
        Args: {
          p_available_cents: number
          p_connection_id: string
          p_currency: string
          p_external_account_id: string
          p_has_bank_account: boolean
          p_observed_at: string
          p_pending_cents: number
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_schedule_listing_state_read: {
        Args: { p_entry_id: string; p_requested_by: string }
        Returns: undefined
      }
      marketplace_set_browser_pool_size: {
        Args: { p_max_browsers: number }
        Returns: Json
      }
      marketplace_set_favorite_notification_settings: {
        Args: {
          p_connection_id: string
          p_enabled: boolean
          p_expected_version: number
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_set_listing_image_order: {
        Args: {
          p_draft_id: string
          p_expected_revision: number
          p_image_ids: string[]
        }
        Returns: Json
      }
      marketplace_set_listing_photo_options: {
        Args: {
          p_draft_id: string
          p_expected_revision: number
          p_options: Json
        }
        Returns: Json
      }
      marketplace_set_message_notification_settings: {
        Args: {
          p_connection_id: string
          p_enabled: boolean
          p_expected_version: number
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_set_notification_category_settings: {
        Args: {
          p_category: string
          p_connection_id: string
          p_enabled: boolean
          p_expected_version: number
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_set_paused: {
        Args: {
          p_connection_id: string
          p_paused: boolean
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_set_sync_schedule: {
        Args: {
          p_authorization_version: number
          p_connection_id: string
          p_enabled: boolean
          p_interval_minutes: number
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_set_vinted_notification_preference: {
        Args: {
          p_category: string
          p_enabled: boolean
          p_expected_version: number
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_settle_published_listing_job: {
        Args: {
          p_connection_id: string
          p_external_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_share_notification_preferences: {
        Args: {
          p_patch: Json
          p_section: string
          p_source_connection_id?: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      marketplace_start_favorite_chat: {
        Args: {
          p_notification_id: string
          p_offer_price_cents?: number
          p_request_id: string
          p_text: string
          p_workspace_id: string
        }
        Returns: Json
      }
      marketplace_sync_actor: {
        Args: { p_workspace_id: string }
        Returns: string
      }
      marketplace_sync_authorization_valid: {
        Args: { p_user_id: string; p_workspace_id: string }
        Returns: boolean
      }
      marketplace_sync_check: {
        Args: {
          p_operation_id: string
          p_runner_id: string
          p_worker_epoch: number
        }
        Returns: Json
      }
      marketplace_sync_dispatch_claim: {
        Args: {
          p_include_scheduled?: boolean
          p_runner_id: string
          p_target_id?: string
          p_worker_epoch: number
          p_worker_id: string
        }
        Returns: Json
      }
      marketplace_sync_enqueue: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: Json
      }
      marketplace_sync_finish: {
        Args: {
          p_operation_id: string
          p_outcome: Json
          p_runner_id: string
          p_worker_epoch: number
        }
        Returns: boolean
      }
      marketplace_sync_heartbeat: {
        Args: {
          p_operation_id: string
          p_runner_id: string
          p_worker_epoch: number
        }
        Returns: Json
      }
      marketplace_sync_prepare_scheduled: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      marketplace_sync_progress: {
        Args: {
          p_operation_id: string
          p_runner_id: string
          p_stage: string
          p_stage_progress?: Json
          p_worker_epoch: number
        }
        Returns: boolean
      }
      marketplace_sync_recover: {
        Args: { p_worker_epoch: number; p_worker_id: string }
        Returns: Json
      }
      marketplace_sync_report_account_ban: {
        Args: {
          p_ban: Json
          p_operation_id: string
          p_runner_id: string
          p_worker_epoch: number
        }
        Returns: boolean
      }
      marketplace_sync_validate: {
        Args: {
          p_operation_id: string
          p_renew?: boolean
          p_runner_id: string
          p_worker_epoch: number
        }
        Returns: Json
      }
      marketplace_take_superseded_listing_images: {
        Args: { p_limit?: number }
        Returns: string[]
      }
      marketplace_validate_favorite_offer_price: {
        Args: {
          p_offer: Json
          p_offer_price_cents: number
          p_original_price_cents: number
        }
        Returns: undefined
      }
      marketplace_vinted_account_signal_record: {
        Args: { p_connection_id: string; p_observed_at: string; p_signal: Json }
        Returns: undefined
      }
      marketplace_worker_claim: { Args: { p_worker_id: string }; Returns: Json }
      marketplace_worker_heartbeat: {
        Args: { p_worker_epoch: number; p_worker_id: string }
        Returns: Json
      }
      marketplace_worker_release: {
        Args: { p_worker_epoch: number; p_worker_id: string }
        Returns: boolean
      }
      marketplace_workspace_authorization_valid: {
        Args: { p_user_id: string; p_workspace_id: string }
        Returns: boolean
      }
      migrate_legacy_category_brand_texts: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      migrate_purchase_costing_legacy: {
        Args: {
          p_confirm: boolean
          p_expected_fingerprint?: string
          p_purchase_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      my_team_invitations: {
        Args: Record<PropertyKey, never>
        Returns: {
          account_name: string
          expires_at: string
          id: number
          inviter_name: string
          role: string
        }[]
      }
      normalize_purchase_seller_details: {
        Args: { p_details: Json }
        Returns: Json
      }
      normalize_sniper_keyword: { Args: { p_value: string }; Returns: string }
      partner_report: { Args: { p_actor: string }; Returns: Json }
      place_store_order: {
        Args: {
          p_buyer_notes: string
          p_customer: Json
          p_items: Json
          p_order_id: string
          p_order_number: string
          p_payment_id: string
          p_payment_method: string
          p_payment_status: string
          p_sale_date: string
          p_shipping_cost: number
          p_status: string
          p_subtotal: number
          p_total: number
          p_workspace_id: string
        }
        Returns: {
          created_at: string
          customer: NonNullable<Json>
          id: string
          order_number: string
          payment_id: string | null
          payment_method: string
          payment_status: string
          shipping_cost: number
          status: string
          subtotal: number
          total: number
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "store_orders"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      platform_chat_badge: { Args: { p_user: string }; Returns: string }
      platform_error_events_list: {
        Args: { p_area: string; p_before_id?: number; p_limit?: number }
        Returns: Json
      }
      platform_error_events_summary: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      platform_error_mark_seen: {
        Args: { p_ids: number[] }
        Returns: undefined
      }
      platform_feature_enabled: {
        Args: { p_feature_key: string }
        Returns: boolean
      }
      platform_is_user_notice: {
        Args: {
          p_code: string
          p_message: string
          p_source: string
          p_state: string
        }
        Returns: boolean
      }
      platform_permissions: { Args: { p_user: string }; Returns: string[] }
      platform_record_error: {
        Args: {
          p_account_label: string
          p_area: string
          p_code: string
          p_detail: Json
          p_message: string
          p_reference_id: string
          p_severity: string
          p_source: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: undefined
      }
      platform_report_app_error: {
        Args: {
          p_code: string
          p_device: string
          p_message: string
          p_page: string
        }
        Returns: boolean
      }
      platform_system_health: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      platform_team_directory: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      platform_team_refresh: { Args: { p_user: string }; Returns: undefined }
      platform_team_request: {
        Args: { p_action: string; p_payload: Json }
        Returns: Json
      }
      prepare_beta_invitation: {
        Args: {
          p_application_id: string
          p_request_id: string
          p_token_hash: string
        }
        Returns: Json
      }
      prepare_beta_withdrawal: {
        Args: { p_application_id: string; p_request_id: string }
        Returns: Json
      }
      prepare_listing: {
        Args: {
          p_catalog_product_id?: string
          p_content?: Json
          p_inventory_item_id?: string
          p_workspace_id: string
        }
        Returns: {
          catalog_product_id: string | null
          category_fields: NonNullable<Json>
          category_id: string | null
          created_at: string
          description: string
          end_reason: string | null
          ended_at: string | null
          id: string
          image_selection_saved: boolean
          inventory_item_id: string | null
          item_details: NonNullable<Json>
          last_listed_at: string | null
          listed_count: number
          online_since: string | null
          platform: string
          postal_code: string | null
          price: number
          price_type: string
          revision: number
          schema_revision: string | null
          shipping_price: number | null
          shipping_type: string
          source_reference: Json | null
          status: string
          target_connection_id: number | null
          title: string
          transfer_images_complete: boolean
          transfer_request_id: string | null
          updated_at: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "listings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      preview_purchase_cost_repair: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: Json
      }
      preview_purchase_costing_legacy: {
        Args: { p_workspace_id: string }
        Returns: {
          classification: string
          item_count: number
          line_count: number
          purchase_id: string
          reason: string
        }[]
      }
      privacy_beta_cleanup: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      privacy_case_summary: {
        Args: {
          p_request: Omit<
            Database["public"]["Tables"]["privacy_requests"]["Row"],
            Database["public"]["Tables"]["privacy_requests"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      privacy_check_removal: { Args: { p_user_id: string }; Returns: undefined }
      privacy_cutover: { Args: Record<PropertyKey, never>; Returns: string }
      privacy_erase_community: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      privacy_hold_request: {
        Args: { p_action: string; p_payload: Json }
        Returns: Json
      }
      privacy_image: { Args: { p_bytes: string }; Returns: string }
      privacy_is_held: {
        Args: { p_id: string; p_kind: string }
        Returns: boolean
      }
      privacy_monitor: { Args: Record<PropertyKey, never>; Returns: Json }
      privacy_page: { Args: { p_rows: Json }; Returns: Json }
      privacy_request: {
        Args: { p_action: string; p_payload: Json }
        Returns: Json
      }
      privacy_support_cleanup: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      privacy_support_request: {
        Args: { p_action: string; p_payload: Json }
        Returns: Json
      }
      privacy_ticket_held: {
        Args: {
          p_ticket: Omit<
            Database["public"]["Tables"]["support_tickets"]["Row"],
            Database["public"]["Tables"]["support_tickets"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      privacy_ticket_version: { Args: { p_ticket_id: number }; Returns: string }
      privacy_ticket_visible: {
        Args: {
          p_image: boolean
          p_ticket: Omit<
            Database["public"]["Tables"]["support_tickets"]["Row"],
            Database["public"]["Tables"]["support_tickets"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      publish_label_draft: {
        Args: {
          p_expected_version: number
          p_request_id: string
          p_revision_id: number
        }
        Returns: Json
      }
      purchase_draft_audit_snapshot: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: Json
      }
      purchase_has_open_prices: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: boolean
      }
      purchase_seller_details_snapshot: {
        Args: {
          p_purchase: Omit<
            Database["public"]["Tables"]["purchases"]["Row"],
            Database["public"]["Tables"]["purchases"]["ComputedFields"]
          >
        }
        Returns: Json
      }
      push_worker_report_status: {
        Args: {
          p_configuration_error: number
          p_enabled: boolean
          p_retry: number
          p_waiting: number
        }
        Returns: undefined
      }
      read_articles_page: {
        Args: {
          p_ascending?: boolean
          p_page?: number
          p_page_size?: number
          p_search?: string
          p_sort?: string
          p_view?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      read_dashboard_overview: {
        Args: {
          p_from: string
          p_monthly: boolean
          p_platform: string
          p_previous_from: string
          p_previous_to: string
          p_row_limit: number
          p_to: string
          p_workspace_id: string
        }
        Returns: Json
      }
      read_list_revision: {
        Args: { p_list: string; p_workspace_id: string }
        Returns: string
      }
      read_purchases_page: {
        Args: {
          p_ascending?: boolean
          p_page?: number
          p_page_size?: number
          p_purchase_id?: string
          p_search?: string
          p_sort?: string
          p_status?: string
          p_supplier_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      read_sales_control_totals: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      read_sales_page: {
        Args: {
          p_ascending?: boolean
          p_from?: string
          p_page?: number
          p_page_size?: number
          p_platform?: string
          p_platform_group?: string[]
          p_returned_only?: boolean
          p_sale_id?: string
          p_search?: string
          p_sort?: string
          p_to?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      read_vinted_account_phone: { Args: { p_id: number }; Returns: string }
      readable_workspace_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      receive_individual_purchase_line: {
        Args: {
          p_item: Json
          p_purchase_id: string
          p_purchase_line_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      receive_purchase_lines: {
        Args: { p_lines: Json; p_purchase_id: string; p_workspace_id: string }
        Returns: Json
      }
      receive_purchase_lines_idempotent: {
        Args: {
          p_lines: Json
          p_purchase_id: string
          p_request_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      record_legacy_inventory_sale: {
        Args: {
          p_inventory_item_id: string
          p_reason: string
          p_sale: Json
          p_workspace_id: string
        }
        Returns: Json
      }
      record_sale: {
        Args: { p_lines: Json; p_sale: Json; p_workspace_id: string }
        Returns: Json
      }
      record_sale_refund: {
        Args: { p_refund: Json; p_workspace_id: string }
        Returns: Json
      }
      record_sale_return: {
        Args: {
          p_buyer_name: string
          p_notes: string
          p_reason: string
          p_refund_amount: number
          p_restock: boolean
          p_restock_action: string
          p_sale_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      record_sale_return_with_inventory: {
        Args: {
          p_buyer_name: string
          p_notes: string
          p_reason: string
          p_refund_amount: number
          p_restock: boolean
          p_restock_action: string
          p_sale_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      record_sniper_listing_category: {
        Args: { p_external_ids: string[]; p_query_id: string }
        Returns: undefined
      }
      record_sniper_search_filter_failure: {
        Args: {
          p_cursor: number
          p_error_kind: string
          p_error_message: string
          p_failure_count: number
          p_next_attempt_at: string
          p_query_id: string
          p_revision: number
          p_run_state: string
          p_status: string
        }
        Returns: undefined
      }
      record_vinted_sale_draft: {
        Args: {
          p_draft_id: string
          p_lines: Json
          p_sale: Json
          p_workspace_id: string
        }
        Returns: Json
      }
      refresh_changed_sniper_listings: {
        Args: { p_listings: Json; p_query_id: string; p_revision: number }
        Returns: number
      }
      refresh_purchase_receiving_status: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: {
          arrived_at: string | null
          content_status: string
          cost_allocation_mode: string
          created_at: string
          discount_amount: number
          entry_status: string
          estimated_delivery: string | null
          finalized_at: string | null
          finalized_by: string | null
          id: string
          notes: string | null
          numbered_at: string | null
          numbering_series_id: number | null
          numbering_version: number | null
          pricing_mode: string | null
          purchase_date: string
          purchase_price: number | null
          receipt_mode: string
          receiving_status: string
          record_number: string | null
          request_id: string | null
          seller_address_extra: string | null
          seller_city: string | null
          seller_country_code: string | null
          seller_details_version: number
          seller_name: string | null
          seller_postal_code: string | null
          seller_street: string | null
          seller_type: string | null
          shipment_status: string
          source_id: string | null
          supplier_id: string | null
          supplier_reference: string | null
          title: string
          total_purchase_cost: number | null
          tracking_carrier: string | null
          tracking_number: string | null
          tracking_status: string
          type: string
          updated_at: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "purchases"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      refund_listing_ai_credit_purchase: {
        Args: { p_payment_intent: string; p_refunded_cents: number }
        Returns: boolean
      }
      reject_beta_application: {
        Args: { p_application_id: string }
        Returns: {
          auth_user_id: string | null
          consent_at: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          email: string
          first_name: string
          granted_days: number | null
          id: string
          invitation_expires_at: string | null
          invitation_last_error: string | null
          invitation_sent_at: string | null
          invitation_status: string
          last_name: string
          operator_email_last_error: string | null
          operator_email_sent_at: string | null
          operator_email_status: string
          receipt_email_last_error: string | null
          receipt_email_sent_at: string | null
          receipt_email_status: string
          registered_at: string | null
          registration_link_kind: string
          rejection_email_last_error: string | null
          rejection_email_sent_at: string | null
          rejection_email_status: string
          revoked_at: string | null
          status: string
          withdrawal_last_error: string | null
          withdrawal_status: string
          withdrawal_user_id: string | null
          withdrawal_workspace_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "beta_applications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      remove_article_stock: {
        Args: {
          p_article_id: string
          p_article_kind: string
          p_notes: string
          p_quantity: number
          p_reason: string
          p_request_id: string
          p_workspace_id: string
        }
        Returns: {
          actor_id: string
          article_id: string
          article_kind: string
          created_at: string
          id: number
          notes: string | null
          quantity: number
          reason: string
          request_id: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "stock_removals"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      remove_sniper_favorite: {
        Args: {
          p_expected_user_id: string
          p_external_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      reopen_purchase_costing: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: Json
      }
      reopen_purchase_costing_with_inventory: {
        Args: { p_purchase_id: string; p_workspace_id: string }
        Returns: Json
      }
      replace_and_delete_brand: {
        Args: {
          p_brand_id: string
          p_replacement_brand_id?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      replace_bank_transactions: {
        Args: { p_transactions: Json; p_workspace_id: string }
        Returns: number
      }
      report_server_storage: {
        Args: {
          p_available_bytes: number
          p_total_bytes: number
          p_used_bytes: number
        }
        Returns: undefined
      }
      request_vinted_listing_catalog_refresh: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      reserve_label_image: {
        Args: { p_input: Json; p_request_id: string }
        Returns: Json
      }
      reserve_listing_ai_credits: {
        Args: {
          p_credits: number
          p_id: string
          p_model: string
          p_monthly_limit: number
          p_operation: string
          p_run_id?: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      reserve_team_listing_credits: {
        Args: {
          p_credits: number
          p_id: string
          p_model: string
          p_monthly_limit: number
          p_operation: string
          p_run_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: string
      }
      reserve_vinted_photo_background_mask: {
        Args: {
          p_input_hash: string
          p_model: string
          p_provider: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      reset_ai_system_prompt: {
        Args: { p_prompt_key: string }
        Returns: undefined
      }
      reset_sniper_search_filter_results: {
        Args: { p_expected_revision: number; p_query_id: string }
        Returns: number
      }
      resolve_legacy_sold_item: {
        Args: {
          p_action: string
          p_inventory_item_id: string
          p_reason: string
          p_workspace_id: string
        }
        Returns: Json
      }
      respond_team_invitation: {
        Args: { p_accept: boolean; p_id: number }
        Returns: undefined
      }
      restore_label_reference: {
        Args: {
          p_expected_version: number
          p_reference_id: number
          p_request_id: string
        }
        Returns: Json
      }
      reverse_catalog_stock_removal: {
        Args: {
          p_reason: string
          p_stock_removal_id: number
          p_workspace_id: string
        }
        Returns: string
      }
      revoke_team_invitation: {
        Args: { p_invitation_id: number }
        Returns: undefined
      }
      run_privacy_cleanup: { Args: Record<PropertyKey, never>; Returns: Json }
      sale_list_figures: {
        Args: { p_from?: string; p_to?: string; p_workspace_id: string }
        Returns: {
          cost_of_goods_sold: number
          margin_percent: number
          result: number
          revenue: number
          sale_id: string
          selling_costs: number
        }[]
      }
      sale_platform_list_valid: {
        Args: { p_platforms: Json }
        Returns: boolean
      }
      save_label_brand: {
        Args: {
          p_expected_version: number
          p_id: number
          p_input: Json
          p_request_id: string
        }
        Returns: Json
      }
      save_label_brand_line: {
        Args: {
          p_expected_version: number
          p_id: number
          p_input: Json
          p_request_id: string
        }
        Returns: Json
      }
      save_label_draft: {
        Args: {
          p_expected_version: number
          p_input: Json
          p_request_id: string
          p_revision_id: number
        }
        Returns: Json
      }
      save_number_series: {
        Args: {
          p_configuration: Json
          p_entity_type: string
          p_expected_version?: number
          p_workspace_id: string
        }
        Returns: {
          entity_type: string
          id: number
          include_year: boolean
          label: string
          minimum_digits: number
          prefix: string
          reset_yearly: boolean
          separator: string
          start_value: number
          updated_at: string
          updated_by: string | null
          version: number
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "number_series"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      save_sale_platforms: {
        Args: {
          p_expected_version: number
          p_platforms: Json
          p_workspace_id: string
        }
        Returns: Json
      }
      save_server_webhook_config: {
        Args: { p_patch: Json; p_workspace_id: string }
        Returns: Json
      }
      save_size_reference: {
        Args: {
          p_brand_id: number
          p_content: Json
          p_expected_version: number
          p_id: number
          p_publish: boolean
          p_request_id: string
        }
        Returns: Json
      }
      save_sniper_favorite: {
        Args: {
          p_expected_user_id: string
          p_import_only?: boolean
          p_item: Json
          p_workspace_id: string
        }
        Returns: boolean
      }
      save_sniper_search_filter: {
        Args: {
          p_brands: Json
          p_catalog_id: number
          p_excluded_title_keywords?: string[]
          p_expected_revision: number
          p_id: string
          p_keyword_mode: string
          p_notes: string
          p_poll_interval_ms: number
          p_price_from?: number
          p_price_to?: number
          p_search_text?: string
          p_title: string
          p_title_keywords: string[]
        }
        Returns: string
      }
      save_sniper_watchlist:
        | {
            Args: {
              p_brand: string
              p_catalog_id: number
              p_condition: string
              p_id: string
              p_price_from: number
              p_price_to: number
              p_search_text: string
              p_title: string
              p_workspace_id: string
            }
            Returns: string
          }
        | {
            Args: {
              p_audience: string
              p_brand: string
              p_catalog_id: number
              p_condition: string
              p_id: string
              p_price_from: number
              p_price_to: number
              p_search_text: string
              p_sizes: string[]
              p_title: string
              p_workspace_id: string
            }
            Returns: string
          }
        | {
            Args: {
              p_audience: string
              p_brand: string
              p_brand_id: number
              p_catalog_id: number
              p_condition: string
              p_id: string
              p_price_from: number
              p_price_to: number
              p_search_text: string
              p_sizes: string[]
              p_title: string
              p_workspace_id: string
            }
            Returns: string
          }
      save_team_commission: {
        Args: {
          p_member_id: string
          p_payout_cents: number
          p_rate_bps: number
          p_workspace_id: string
        }
        Returns: undefined
      }
      save_team_role: {
        Args: {
          p_id: number
          p_name: string
          p_permissions: string[]
          p_workspace_id: string
        }
        Returns: number
      }
      seed_default_expense_categories: {
        Args: { p_workspace_id: string }
        Returns: undefined
      }
      set_ai_system_prompt: {
        Args: { p_content: string; p_prompt_key: string }
        Returns: {
          content: string
          prompt_key: string
          updated_at: string
          updated_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "ai_system_prompts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_catalog_product_archived: {
        Args: {
          p_archived: boolean
          p_product_id: string
          p_workspace_id: string
        }
        Returns: {
          archived_at: string | null
          archived_by: string | null
          brand: string | null
          brand_id: string | null
          category: string | null
          category_id: string | null
          color: string | null
          condition: string | null
          condition_notes: string | null
          created_at: string
          description: string | null
          ean: string | null
          id: string
          is_public_store: boolean
          listing_price: number | null
          material: string | null
          model: string | null
          seo_description: string | null
          seo_title: string | null
          size: string | null
          sku: string | null
          title: string
          tracking_mode: string
          updated_at: string
          url_handle: string | null
          variant_group_id: string | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "catalog_products"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_inventory_item_archived: {
        Args: { p_archived: boolean; p_item_id: string; p_workspace_id: string }
        Returns: {
          allocated_purchase_cost: number | null
          archived_at: string | null
          archived_by: string | null
          brand: string | null
          brand_id: string | null
          category: string | null
          category_id: string | null
          condition: string
          created_at: string
          description: string | null
          dimension_height_cm: number | null
          dimension_length_cm: number | null
          dimension_width_cm: number | null
          ean: string | null
          expected_value: number | null
          id: string
          is_public_store: boolean
          model: string | null
          purchase_id: string | null
          purchase_line_id: string | null
          sku: string | null
          source_package_line_id: string | null
          status: string
          stock_removed_at: string | null
          tax_mode_override: string | null
          tax_purchase_cost: number | null
          title: string
          updated_at: string
          weight_g: number | null
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "inventory_items"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_label_brand_archive: {
        Args: {
          p_archived: boolean
          p_expected_version: number
          p_id: number
          p_line: boolean
          p_request_id: string
        }
        Returns: Json
      }
      set_label_image_permission: {
        Args: {
          p_allowed_use: string
          p_asset_id: number
          p_attribution: string
          p_expected_version: number
          p_request_id: string
          p_status: string
        }
        Returns: Json
      }
      set_label_library_enabled: {
        Args: { p_enabled: boolean; p_request_id: string }
        Returns: Json
      }
      set_listing_online: {
        Args: { p_listing_id: string; p_workspace_id: string }
        Returns: {
          catalog_product_id: string | null
          category_fields: NonNullable<Json>
          category_id: string | null
          created_at: string
          description: string
          end_reason: string | null
          ended_at: string | null
          id: string
          image_selection_saved: boolean
          inventory_item_id: string | null
          item_details: NonNullable<Json>
          last_listed_at: string | null
          listed_count: number
          online_since: string | null
          platform: string
          postal_code: string | null
          price: number
          price_type: string
          revision: number
          schema_revision: string | null
          shipping_price: number | null
          shipping_type: string
          source_reference: Json | null
          status: string
          target_connection_id: number | null
          title: string
          transfer_images_complete: boolean
          transfer_request_id: string | null
          updated_at: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "listings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_platform_feature_switch: {
        Args: {
          p_enabled: boolean
          p_feature_key: string
          p_maintenance_message?: string
        }
        Returns: {
          enabled: boolean
          feature_key: string
          maintenance_message: string | null
          updated_at: string
          updated_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "platform_feature_switches"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_purchase_line_eans: {
        Args: { p_lines: Json; p_workspace_id: string }
        Returns: undefined
      }
      set_sniper_feed_settings: {
        Args: {
          p_category_poll_interval_seconds: number
          p_max_category_sources: number
        }
        Returns: undefined
      }
      set_sniper_query_active: {
        Args: { p_active: boolean; p_id: string }
        Returns: undefined
      }
      set_sniper_watchlist_active: {
        Args: { p_active: boolean; p_id: string; p_workspace_id: string }
        Returns: undefined
      }
      set_workspace_company_logo: {
        Args: { p_logo_path: string; p_workspace_id: string }
        Returns: Json
      }
      set_workspace_shop_enabled: {
        Args: {
          p_enabled: boolean
          p_expected_version: number
          p_workspace_id: string
        }
        Returns: Json
      }
      set_workspace_shop_entitlement: {
        Args: { p_entitled: boolean; p_workspace_id: string }
        Returns: Json
      }
      sniper_can_access_feed_topic: {
        Args: { p_topic: string }
        Returns: boolean
      }
      sniper_can_access_workspace: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      sniper_check_favorite_scope: {
        Args: { p_expected_user_id: string; p_workspace_id: string }
        Returns: string
      }
      sniper_favorites_page: {
        Args: {
          p_before_id?: string
          p_before_time?: string
          p_expected_user_id: string
          p_limit?: number
          p_workspace_id: string
        }
        Returns: Json
      }
      sniper_feed_access_status: {
        Args: { p_workspace_id: string }
        Returns: string
      }
      sniper_feed_bots: {
        Args: { p_workspace_id: string }
        Returns: {
          id: string
          title: string
        }[]
      }
      sniper_feed_capacity: { Args: Record<PropertyKey, never>; Returns: Json }
      sniper_feed_categories: {
        Args: { p_workspace_id: string }
        Returns: {
          catalog_id: number
        }[]
      }
      sniper_feed_import_brand: {
        Args: { p_brand_id: number; p_workspace_id: string }
        Returns: string
      }
      sniper_feed_matches_size: {
        Args: { p_filter_size: string; p_listing_size: string }
        Returns: boolean
      }
      sniper_feed_search:
        | {
            Args: {
              p_before_id: string
              p_before_time: string
              p_brand: string
              p_limit: number
              p_max_price: number
              p_min_price: number
              p_size: string
              p_title_query?: string
              p_watchlist_id: string
              p_workspace_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_audience: string
              p_before_id: string
              p_before_time: string
              p_brand: string
              p_catalog_id: number
              p_limit: number
              p_max_price: number
              p_min_price: number
              p_query_id?: string
              p_size: string
              p_sizes: string[]
              p_title_query: string
              p_watchlist_id: string
              p_workspace_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_after_time: string
              p_audience: string
              p_before_id: string
              p_before_time: string
              p_brand: string
              p_catalog_id: number
              p_limit: number
              p_max_price: number
              p_min_price: number
              p_query_id: string
              p_size: string
              p_sizes: string[]
              p_title_query: string
              p_watchlist_id: string
              p_workspace_id: string
            }
            Returns: Json
          }
      sniper_listing_after_reset: {
        Args: {
          p_baseline_external_id: string
          p_external_id: string
          p_first_seen_at: string
          p_reset_at: string
        }
        Returns: boolean
      }
      sniper_listing_has_source: {
        Args: {
          p_discovered_by: string
          p_listing_id: string
          p_source_ids: string[]
        }
        Returns: boolean
      }
      sniper_normalize_favorite_item: { Args: { p_item: Json }; Returns: Json }
      sniper_notify_feed_updates: {
        Args: { p_query_id: string }
        Returns: undefined
      }
      sniper_protected_feed_listing_ids: {
        Args: Record<PropertyKey, never>
        Returns: {
          listing_id: string
        }[]
      }
      sniper_purge_expired_listings: {
        Args: { p_batch_size?: number }
        Returns: number
      }
      sniper_query_listing_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          listing_count: number
          query_id: string
        }[]
      }
      sniper_search_feed_brands: {
        Args: { p_term: string; p_workspace_id: string }
        Returns: {
          brand: string
        }[]
      }
      sniper_search_filter_matches_title: {
        Args: {
          p_query: Omit<
            Database["public"]["Tables"]["sniper_queries"]["Row"],
            Database["public"]["Tables"]["sniper_queries"]["ComputedFields"]
          >
          p_title: string
        }
        Returns: boolean
      }
      sniper_supported_brands: {
        Args: { p_workspace_id: string }
        Returns: {
          brand: string
        }[]
      }
      sniper_title_contains_keyword: {
        Args: { p_keyword: string; p_title: string }
        Returns: boolean
      }
      sniper_user_workspace_access_status: {
        Args: { p_user_id: string; p_workspace_id: string }
        Returns: string
      }
      sniper_vinted_audience_root_ids: {
        Args: { p_audience: string }
        Returns: number[]
      }
      sniper_watchlist_matches: {
        Args: {
          p_listing: Omit<
            Database["public"]["Tables"]["sniper_listings"]["Row"],
            Database["public"]["Tables"]["sniper_listings"]["ComputedFields"]
          >
          p_watchlist: Omit<
            Database["public"]["Tables"]["sniper_watchlists"]["Row"],
            Database["public"]["Tables"]["sniper_watchlists"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      sniper_watchlist_matches_criteria: {
        Args: {
          p_listing: Omit<
            Database["public"]["Tables"]["sniper_listings"]["Row"],
            Database["public"]["Tables"]["sniper_listings"]["ComputedFields"]
          >
          p_watchlist: Omit<
            Database["public"]["Tables"]["sniper_watchlists"]["Row"],
            Database["public"]["Tables"]["sniper_watchlists"]["ComputedFields"]
          >
        }
        Returns: boolean
      }
      sniper_watchlist_source_keys:
        | {
            Args: { p_audience: string; p_catalog_id: number }
            Returns: string[]
          }
        | {
            Args: {
              p_audience: string
              p_brand_id: number
              p_catalog_id: number
            }
            Returns: string[]
          }
      stock_lot_reserved_quantity: {
        Args: { p_lot_id: string }
        Returns: number
      }
      stop_unused_sniper_feed_sources: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      submit_label_draft: {
        Args: {
          p_expected_version: number
          p_request_id: string
          p_revision_id: number
        }
        Returns: Json
      }
      tax_cost_allocations: { Args: { p_unit_costs: number[] }; Returns: Json }
      team_action_allowed: {
        Args: { p_actor: string; p_kind: string; p_workspace_id: string }
        Returns: boolean
      }
      team_can_read_settings: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      team_can_sell: { Args: { p_workspace_id: string }; Returns: boolean }
      team_candidate: {
        Args: { p_query: string; p_workspace_id: string }
        Returns: {
          display_name: string
          handle: string
          user_id: string
        }[]
      }
      team_cloud_seller: {
        Args: { p_actor: string; p_workspace_id: string }
        Returns: boolean
      }
      team_commission_summary: {
        Args: { p_workspace_id: string }
        Returns: {
          balance_cents: number
          listed: number
          member_id: string
          member_name: string
          paid_cents: number
          rate_bps: number
          sold: number
        }[]
      }
      team_credit_balance: {
        Args: { p_actor: string; p_workspace_id: string }
        Returns: Json
      }
      team_credit_owner: {
        Args: { p_actor: string; p_workspace_id: string }
        Returns: string
      }
      team_ebay_seller: { Args: { p_workspace_id: string }; Returns: string }
      team_email_has_account: { Args: { p_email: string }; Returns: boolean }
      team_has_permission: {
        Args: { p_area: string; p_workspace_id: string }
        Returns: boolean
      }
      team_inviter_name: { Args: { p_user_id: string }; Returns: string }
      team_listing_permission_valid: {
        Args: { p_permission_id: number; p_user_id: string; p_version?: number }
        Returns: boolean
      }
      team_lock_listing_workspace: {
        Args: { p_workspace_id: string }
        Returns: undefined
      }
      team_message_permission_valid: {
        Args: {
          p_connection_id: string
          p_user_id: string
          p_version?: number
          p_workspace_id: string
        }
        Returns: boolean
      }
      team_notification_settings: {
        Args: { p_muted?: string[]; p_workspace_id: string }
        Returns: string[]
      }
      team_permissions: {
        Args: { p_user_id: string; p_workspace_id: string }
        Returns: string[]
      }
      team_readable_workspace_ids: {
        Args: { p_areas: string[] }
        Returns: string[]
      }
      team_role: { Args: { p_workspace_id: string }; Returns: string }
      team_seller_valid: {
        Args: { p_actor: string; p_workspace_id: string }
        Returns: boolean
      }
      unbundle_shipping_order: {
        Args: { p_bundled_order_id: string; p_workspace_id: string }
        Returns: {
          bundled_item_titles: string[] | null
          bundled_order_ids: string[] | null
          bundled_orders_snapshot: Json | null
          carrier: string
          carrier_transaction_id: string | null
          created_at: string
          customer: NonNullable<Json>
          id: string
          is_bundled: boolean
          item_condition: string | null
          item_sku: string | null
          item_title: string
          label_price: number | null
          notes: string | null
          order_date: string
          order_number: string
          package_type: string
          platform: string
          sale_id: string | null
          sale_price: number
          shipped_at: string | null
          status: string
          tracking_number: string | null
          tracking_url: string | null
          workspace_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "shipping_orders"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      update_product_media_layout: {
        Args: {
          p_expected_media_ids: string[]
          p_ordered_media_ids: string[]
          p_product_id: string
          p_workspace_id: string
        }
        Returns: {
          alt_text: string | null
          catalog_product_id: string
          created_at: string
          file_name: string | null
          file_size: number | null
          id: string
          is_primary: boolean
          mime_type: string | null
          sort_order: number
          storage_path: string
          workspace_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "catalog_product_media"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      update_purchase_draft: {
        Args: {
          p_expenses?: Json
          p_lines?: Json
          p_purchase: Json
          p_purchase_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      update_purchase_seller_details: {
        Args: {
          p_details: Json
          p_expected_version: number
          p_purchase_id: string
          p_reason?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      update_purchase_tracking: {
        Args: {
          p_purchase_id: string
          p_tracking_carrier: string
          p_tracking_number: string
          p_tracking_status: string
        }
        Returns: Json
      }
      update_purchase_workflow: {
        Args: { p_purchase_id: string; p_status: string }
        Returns: Json
      }
      update_workspace_company_settings: {
        Args: { p_profile: Json; p_tax_mode: string; p_workspace_id: string }
        Returns: Json
      }
      upsert_sniper_query:
        | {
            Args: {
              p_brand_id: number
              p_catalog_id: number
              p_id: string
              p_notes: string
              p_poll_interval_ms: number
              p_price_from: number
              p_price_to: number
              p_search_text: string
            }
            Returns: string
          }
        | {
            Args: {
              p_brand_id: number
              p_id: string
              p_notes: string
              p_poll_interval_ms: number
              p_title: string
            }
            Returns: string
          }
      user_can_access_workspace: {
        Args: { p_user_id: string; p_workspace_id: string }
        Returns: boolean
      }
      user_has_workspace_access: {
        Args: { p_user_id: string }
        Returns: boolean
      }
      validate_inventory_item_sale_integrity: {
        Args: { p_inventory_item_id: string }
        Returns: undefined
      }
      validate_listing_content: { Args: { p_content: Json }; Returns: Json }
      validate_listing_item_details: {
        Args: { p_details: Json }
        Returns: Json
      }
      validate_size_reference: {
        Args: { p_content: Json; p_publish: boolean }
        Returns: Json
      }
      validate_subscription_team: {
        Args: {
          p_actor: string
          p_downgrade: boolean
          p_plan_key: string
          p_removals: Json
        }
        Returns: undefined
      }
      vinted_account_phone_key: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      vinted_cloud_account_capacity: {
        Args: { p_workspace_id: string }
        Returns: {
          free_slots: number
          used_slots: number
        }[]
      }
      vinted_listing_catalog_status: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      vinted_media_library_usage: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      vinted_monitor_feedback: {
        Args: { p_category?: string; p_workspace_id: string }
        Returns: {
          category: string
          mine: boolean
          votes: number
        }[]
      }
      vinted_monitor_market: {
        Args: { p_days: number; p_workspace_id: string }
        Returns: {
          duration: number
          kind: string
          label: string
          mature: number
          previous: number
          previous_price: number
          price: number
          recent: number
          sold_fast: number
        }[]
      }
      vinted_refresh_shipments: {
        Args: { p_connection_id: string; p_workspace_id: string }
        Returns: undefined
      }
      vinted_request_accounts: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      vinted_request_runs_record: { Args: { p_runs: Json }; Returns: number }
      vinted_request_runs_summary: { Args: { p_hours?: number }; Returns: Json }
      vinted_schedule_label: { Args: { p_retry?: boolean; p_sale: string }; Returns: undefined }
      vinted_shipment_has_chat_alert: {
        Args: { p_notification_id: number }
        Returns: boolean
      }
      vinted_shipping_plan: { Args: { p_action_id: string }; Returns: Json }
      vinted_team_notification_target: {
        Args: { p_notification_id: number }
        Returns: {
          connection_id: string
          conversation_id: string
          feedback_id: string
          item_image_url: string
        }[]
      }
      web_push_allowed_categories: {
        Args: { p_user_id: string; p_workspace_id: string }
        Returns: string[]
      }
      web_push_authorize: {
        Args: {
          p_claim_token: string
          p_delivery_id: string
          p_generation: string
        }
        Returns: Json
      }
      web_push_can_deliver: {
        Args: {
          p_category: string
          p_connection_id: string
          p_session_id: string
          p_user_id: string
          p_workspace_id: string
        }
        Returns: boolean
      }
      web_push_claim: {
        Args: {
          p_allow_all?: boolean
          p_key_id: string
          p_pilot_devices?: string[]
          p_pilot_users?: string[]
        }
        Returns: {
          binding_generation: string
          claim_token: string
          id: string
        }[]
      }
      web_push_cleanup: { Args: Record<PropertyKey, never>; Returns: undefined }
      web_push_enqueue_event: {
        Args: {
          p_category: string
          p_connection_id: string
          p_device_id?: string
          p_source_key: string
          p_target: Json
          p_workspace_id: string
        }
        Returns: string
      }
      web_push_enqueue_test: {
        Args: { p_device_id: string; p_workspace_id: string }
        Returns: string
      }
      web_push_finish: {
        Args: {
          p_claim_token: string
          p_delivery_id: string
          p_generation: string
          p_result: string
          p_retry_after_ms?: number
        }
        Returns: boolean
      }
      web_push_hash_equal: {
        Args: { p_left: string; p_right: string }
        Returns: boolean
      }
      web_push_health: { Args: Record<PropertyKey, never>; Returns: Json }
      web_push_renew_subscription: {
        Args: {
          p_key_id: string
          p_old_auth: string
          p_old_endpoint_hash: string
          p_subscription: Json
        }
        Returns: string
      }
      web_push_revoke_binding: {
        Args: { p_generation_id: string; p_token_hash: string }
        Returns: undefined
      }
      web_push_settings: {
        Args: { p_input: Json; p_session_id: string; p_user_id: string }
        Returns: Json
      }
      workspace_access_is_valid: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      workspace_has_business_data: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      workspace_license_access: {
        Args: Record<PropertyKey, never>
        Returns: {
          access_status: string
          ends_at: string
          server_time: string
          workspace_id: string
        }[]
      }
      workspace_shop_active: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      workspace_team_member_count: {
        Args: { p_workspace_id: string }
        Returns: number
      }
      workspace_team_member_limit: {
        Args: { p_workspace_id: string }
        Returns: number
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
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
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
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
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
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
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
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
