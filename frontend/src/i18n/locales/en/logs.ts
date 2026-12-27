export default {
  "title": "Log Center",
  "description": "Review user operations, authentication, audit tasks, system errors and security events",
  "refresh": "Refresh",
  "refreshing": "Refreshing",
  "export": "Export logs",
  "exporting": "Exporting",
  "exportFailed": "Could not export logs",
  "loadFailed": "Could not load logs",
  "retry": "Retry",
  "stats": {
    "total": "Total logs",
    "last24h": "Last 24 hours",
    "errors": "Errors",
    "activeUsers24h": "Active users (24h)"
  },
  "filters": {
    "category": "Category",
    "allCategories": "All",
    "categories": {
      "operation": "Operations",
      "auth": "Authentication",
      "task": "Tasks",
      "model": "Model calls",
      "sandbox": "Sandbox",
      "system": "System",
      "security": "Security"
    },
    "level": "Level",
    "allLevels": "All levels",
    "levels": {
      "info": "Info",
      "warning": "Warning",
      "error": "Error",
      "critical": "Critical"
    },
    "module": "Module",
    "allModules": "All modules",
    "searchPlaceholder": "Search user, action, path or IP",
    "range": "Time range",
    "ranges": {
      "all": "All time",
      "1h": "Last hour",
      "24h": "Last 24 hours",
      "7d": "Last 7 days"
    },
    "reset": "Reset filters"
  },
  "modules": {
    "agent_tasks": "Audit tasks",
    "auth": "Authentication",
    "users": "User management",
    "projects": "Projects",
    "members": "Project members",
    "scan": "Instant analysis",
    "config": "Configuration",
    "database": "Data management",
    "prompts": "Prompt templates",
    "rules": "Audit rules",
    "ssh_keys": "SSH keys",
    "runtime": "Runtime containers",
    "model": "Model calls",
    "sandbox": "Sandbox",
    "system": "System",
    "logs": "Log center"
  },
  "table": {
    "time": "Time",
    "category": "Category",
    "level": "Level",
    "user": "User",
    "module": "Module",
    "action": "Action",
    "target": "Target",
    "ip": "IP",
    "result": "Result",
    "duration": "Duration",
    "loading": "Loading logs",
    "empty": "No logs yet",
    "noResults": "No logs match the current filters",
    "expand": "Expand details",
    "collapse": "Collapse details",
    "method": "Method",
    "path": "Path",
    "detail": "Details",
    "userAgent": "User agent",
    "statusCode": "Status code",
    "noDetail": "No details",
    "systemUser": "System",
    "unknownUser": "Unknown user"
  },
  "result": {
    "success": "Success",
    "failed": "Failed",
    "cancelled": "Cancelled"
  },
  "pagination": {
    "previous": "Previous",
    "next": "Next",
    "page": "Page {{page}} / {{total}}",
    "total": "{{total}} total"
  },
  "actions": {
    "auth": {
      "login": {
        "success": "Signed in",
        "failed": "Sign-in failed",
        "blocked": "Sign-in blocked",
        "rate_limited": "Too many sign-in attempts"
      },
      "register": {
        "success": "Registered",
        "disabled": "Registration disabled",
        "duplicate": "Duplicate registration"
      },
      "password": {
        "changed": "Password changed",
        "reset": "Password reset"
      }
    },
    "task": {
      "started": "Task started",
      "completed": "Task completed",
      "failed": "Task failed",
      "cancelled": "Task cancelled",
      "create": "Created audit task",
      "start": "Started task",
      "resume": "Resumed task",
      "cancel": "Cancelled task",
      "delete": "Deleted task"
    },
    "instant_analysis": {
      "started": "Instant analysis started",
      "completed": "Instant analysis completed",
      "failed": "Instant analysis failed",
      "cancelled": "Instant analysis cancelled",
      "create": "Submitted instant analysis",
      "delete": "Deleted instant analysis",
      "clear_history": "Cleared analysis history"
    },
    "system": {
      "unhandled_exception": "Unhandled exception"
    },
    "model": {
      "chat": "Model chat",
      "chat_raw": "Model chat (raw)",
      "stream": "Model stream call",
      "analyze": "Code analysis call",
      "analyze_custom_prompt": "Custom prompt analysis"
    },
    "sandbox": {
      "started": "Sandbox started",
      "start_failed": "Sandbox start failed",
      "baseline_sast": "Baseline static scan"
    },
    "user": {
      "create": "Created user",
      "update": "Updated user",
      "update_me": "Updated profile",
      "delete": "Deleted user",
      "toggle_status": "Toggled user status",
      "approve": "Approved user"
    },
    "project": {
      "create": "Created project",
      "update": "Updated project",
      "delete": "Deleted project",
      "restore": "Restored project",
      "delete_permanent": "Permanently deleted project",
      "upload_zip": "Uploaded project ZIP",
      "delete_zip": "Deleted project ZIP"
    },
    "member": {
      "add": "Added project member",
      "update": "Updated project member",
      "remove": "Removed project member"
    },
    "config": {
      "update_system_settings": "Updated system settings",
      "update_user_settings": "Updated personal settings",
      "reset_user_settings": "Reset personal settings",
      "create_llm_profile": "Created model profile",
      "update_llm_profile": "Updated model profile",
      "delete_llm_profile": "Deleted model profile",
      "test_llm": "Tested model connection"
    },
    "database": {
      "import": "Imported data",
      "clear": "Cleared data"
    },
    "prompt": {
      "create": "Created prompt template",
      "update": "Updated prompt template",
      "delete": "Deleted prompt template",
      "test": "Tested prompt template",
      "set_default": "Set default prompt template"
    },
    "rule_set": {
      "create": "Created rule set",
      "update": "Updated rule set",
      "delete": "Deleted rule set",
      "import": "Imported rule set"
    },
    "rule": {
      "create": "Created audit rule",
      "update": "Updated audit rule",
      "delete": "Deleted audit rule",
      "toggle": "Toggled audit rule"
    },
    "finding": {
      "update": "Updated finding triage",
      "translate": "Translated finding"
    },
    "ssh_key": {
      "generate": "Generated SSH key",
      "delete": "Deleted SSH key",
      "test": "Tested SSH connection",
      "clear_known_hosts": "Cleared known_hosts"
    },
    "runtime": {
      "container_start": "Started container",
      "container_stop": "Stopped container",
      "container_restart": "Restarted container"
    },
    "api": {
      "get": "API request",
      "post": "API request",
      "put": "API request",
      "patch": "API request",
      "delete": "API request"
    }
  }
};