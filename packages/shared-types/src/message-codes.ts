/**
 * Stable ids of the error messages a user of the web client sees: `messageCode` in an error answer, next to the
 * English `message`. The client shows its own text for a code it knows (`errors.codes.*`) and `message` otherwise.
 * A code keeps its meaning; it is not renamed or reused. Values a text needs are in `messageParams`.
 */
export const MESSAGE_CODES = [
  // not found
  'project_not_found', 'system_project_not_found', 'parent_project_not_found', 'file_not_found', 'user_not_found',
  'startup_not_found', 'member_not_found', 'element_lock_not_found', 'share_not_found', 'invitation_not_found',
  'notification_not_found', 'token_not_found', 'connection_not_found', 'authorization_request_not_found',
  // rights
  'system_read_only', 'shared_read_only', 'startup_user_no_project_change', 'startup_user_no_project_create',
  'startup_user_no_settings', 'startup_admin_only_link', 'force_check_in_admin_only', 'admin_only',
  // projects and files
  'project_depth_limit', 'file_changed', 'file_name_taken', 'file_name_invalid', 'file_too_large',
  // checked-out elements
  'element_name_invalid', 'element_already_yours', 'element_held', 'element_held_by_other', 'element_not_yours',
  'lock_request_own_element', 'lock_request_recent',
  // sharing and members
  'share_owner_only', 'share_personal_only', 'share_self', 'share_exists', 'share_limit', 'share_invite_limit',
  'share_not_waiting', 'verify_email_first', 'startup_slug_taken', 'member_exists',
  // signing in and settings
  'login_failed', 'email_not_verified', 'google_token_invalid', 'google_email_not_verified', 'password_not_set',
  'current_password_wrong', 'reset_link_invalid', 'token_limit',
  // AI chat and bug reports
  'ai_key_missing', 'ai_key_unreadable', 'ai_free_limit', 'ai_rate_limit', 'bug_screenshot_too_large', 'bug_report_limit',
  // general
  // `messageParams.field` is the name of the field in the request; the client has a label for it (`errors.fields.*`)
  'field_required', 'field_too_short', 'field_too_long', 'field_invalid',
  'input_invalid', 'too_many_attempts', 'server_error',
] as const;

export type MessageCode = (typeof MESSAGE_CODES)[number];
export type MessageParams = Record<string, string | number>;
