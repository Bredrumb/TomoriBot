export default {
  "scheduled-task": {
    description: `Manage scheduled tasks and reminders.`,
    edit: {
      picker_question: `Which task do you want to edit?`,
      description: `Edit a scheduled task or reminder.`,
      select_modal_title: `Edit Scheduled Task`,
      select_label: `Scheduled Task to Edit`,
      select_description: `Choose which scheduled task or reminder to edit`,
      select_placeholder: `Select a scheduled task...`,
      select_option_description: `[{persona_name}] {reminder_time} ({timezone}) {target_channel} | {reminder_type}{repeat_text}{manager_created_by_text}`,
      select_type_task: `task`,
      select_type_reminder: `reminder for {user_nickname}`,
      select_repeat_text: ` | repeats every {hours}h`,
      select_repeat_months_text: ` | repeats every {months}mo`,
      select_repeat_minutes_text: ` | repeats every {minutes}m`,
      select_manager_created_by_text: ` | created by {creator_name}`,
      no_entries_title: `No Scheduled Tasks`,
      no_entries: `There are no scheduled tasks or reminders to edit. Set one by asking me to remind you or schedule a task.`,
      confirm_title: `Edit This Scheduled Task?`,
      confirm_details: `**Content:** {reminder_purpose}
**Next Trigger:** {reminder_time}
**Repeat:** {repeat_text}
**Type:** {reminder_type}
**Target User:** {target_user}
**Channel:** {target_channel}`,
      modal_title: `Edit Scheduled Task`,
      purpose_input_label: `Reminder/Task Content`,
      purpose_input_description: `The text the bot sees when this triggers.`,
      purpose_input_placeholder: `What should I remember or do?`,
      time_input_label: `Next Trigger Time`,
      time_input_description: `Use 24-hour time, such as 14:30 or 1430.`,
      time_input_placeholder: `14:30`,
      interval_input_label: `Repeat Interval`,
      interval_format_description: `Use 15m, 2h, 1mo, or 0 for a one-time task.`,
      repeat_limit_input_label: `Repeat Limit`,
      repeat_limit_input_description: `Enter deliveries left or YYYY-MM-DD_HH:MM in server time. Blank clears the limit.`,
      invalid_repeat_limit_title: `Invalid Repeat Limit`,
      invalid_repeat_limit_description: `Choose a repeat interval and a limit that allows the next delivery.`,
      clear_window_for_months: `Ask the bot to clear the daily window before switching to months.`,
      reminder_checkbox_label: `Is a reminder for me`,
      reminder_checkbox_description: `Will ping you every trigger.`,
      type_reminder: `Reminder`,
      type_task: `Task`,
      target_none: `None`,
      invalid_content_title: `Invalid Content`,
      invalid_content_description: `The scheduled task content cannot be empty.`,
      invalid_time_title: `Invalid Trigger Time`,
      invalid_time_description: `Enter a 24-hour time like \`14:30\`, \`1430\`, \`00:00\`, or \`2400\`.`,
      invalid_interval_title: `Invalid Interval`,
      no_changes_title: `No Changes`,
      no_changes_description: `The scheduled task was not changed.`,
      success_title: `Scheduled Task Updated`,
      success_details: `**Content:** {reminder_purpose}
**Next Trigger:** {reminder_time}
**Repeat:** {repeat_text}
**Type:** {reminder_type}
**Target User:** {target_user}
**Channel:** {target_channel}`,
    },
    remove: {
      picker_question: `Which task do you want to remove?`,
      description: `Remove a scheduled task or reminder.`,
      modal_title: `Remove Scheduled Task`,
      select_label: `Scheduled Task to Remove`,
      select_description: `Choose which scheduled task or reminder to remove`,
      select_placeholder: `Select a scheduled task...`,
      select_option_description: `[{persona_name}] {reminder_time} ({timezone}) #{target_channel}{repeat_text}{manager_created_by_text}`,
      select_repeat_text: ` | repeats every {hours}h`,
      select_repeat_months_text: ` | repeats every {months}mo`,
      select_repeat_minutes_text: ` | repeats every {minutes}m`,
      select_manager_created_by_text: ` | created by {creator_name}`,
      no_entries_title: `No Scheduled Tasks`,
      no_entries: `There are no scheduled tasks or reminders to remove. Set one by asking me to remind you or schedule a task.`,
      success_title: `Scheduled Task Removed`,
      success_description: `Successfully removed: "{reminder_purpose}"`,
    },
  },
};
