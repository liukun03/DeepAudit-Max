export default {
  "title": "日志中心",
  "description": "集中查看用户操作、登录认证、审计任务、系统异常与安全事件日志",
  "refresh": "刷新",
  "refreshing": "刷新中",
  "export": "导出日志",
  "exporting": "导出中",
  "exportFailed": "导出日志失败",
  "loadFailed": "加载日志失败",
  "retry": "重试",
  "stats": {
    "total": "日志总数",
    "last24h": "近 24 小时",
    "errors": "异常日志",
    "activeUsers24h": "近 24 小时活跃用户"
  },
  "filters": {
    "category": "类别",
    "allCategories": "全部",
    "categories": {
      "operation": "操作",
      "auth": "认证",
      "task": "任务",
      "model": "模型调用",
      "sandbox": "沙箱",
      "system": "系统",
      "security": "安全"
    },
    "level": "级别",
    "allLevels": "全部级别",
    "levels": {
      "info": "信息",
      "warning": "警告",
      "error": "错误",
      "critical": "严重"
    },
    "module": "模块",
    "allModules": "全部模块",
    "searchPlaceholder": "搜索用户、操作、路径或 IP",
    "range": "时间范围",
    "ranges": {
      "all": "全部时间",
      "1h": "近 1 小时",
      "24h": "近 24 小时",
      "7d": "近 7 天"
    },
    "reset": "重置筛选"
  },
  "modules": {
    "agent_tasks": "审计任务",
    "auth": "认证",
    "users": "用户管理",
    "projects": "项目",
    "members": "项目成员",
    "scan": "即时分析",
    "config": "配置中心",
    "database": "数据管理",
    "prompts": "提示词模板",
    "rules": "审计规则",
    "ssh_keys": "SSH 密钥",
    "runtime": "运行容器",
    "model": "模型调用",
    "sandbox": "沙箱",
    "system": "系统",
    "logs": "日志中心"
  },
  "table": {
    "time": "时间",
    "category": "类别",
    "level": "级别",
    "user": "用户",
    "module": "模块",
    "action": "操作",
    "target": "对象",
    "ip": "IP",
    "result": "结果",
    "duration": "耗时",
    "loading": "正在加载日志",
    "empty": "暂无日志",
    "noResults": "当前筛选下没有日志",
    "expand": "展开详情",
    "collapse": "收起详情",
    "method": "请求方法",
    "path": "请求路径",
    "detail": "详情",
    "userAgent": "用户代理",
    "statusCode": "状态码",
    "noDetail": "暂无详情",
    "systemUser": "系统",
    "unknownUser": "未知用户"
  },
  "result": {
    "success": "成功",
    "failed": "失败",
    "cancelled": "已取消"
  },
  "pagination": {
    "previous": "上一页",
    "next": "下一页",
    "page": "第 {{page}} / {{total}} 页",
    "total": "共 {{total}} 条"
  },
  "actions": {
    "auth": {
      "login": {
        "success": "登录成功",
        "failed": "登录失败",
        "blocked": "登录被拒绝",
        "rate_limited": "登录过于频繁"
      },
      "register": {
        "success": "注册成功",
        "disabled": "注册已关闭",
        "duplicate": "重复注册"
      },
      "password": {
        "changed": "修改密码",
        "reset": "重置密码"
      }
    },
    "task": {
      "started": "任务开始",
      "completed": "任务完成",
      "failed": "任务失败",
      "cancelled": "任务取消",
      "create": "创建审计任务",
      "start": "启动任务",
      "resume": "断点续跑",
      "cancel": "取消任务",
      "delete": "删除任务"
    },
    "instant_analysis": {
      "started": "即时分析开始",
      "completed": "即时分析完成",
      "failed": "即时分析失败",
      "cancelled": "即时分析取消",
      "create": "提交即时分析",
      "delete": "删除即时分析",
      "clear_history": "清空分析历史"
    },
    "system": {
      "unhandled_exception": "未捕获异常"
    },
    "model": {
      "chat": "模型对话",
      "chat_raw": "模型对话（原始）",
      "stream": "模型流式调用",
      "analyze": "代码分析调用",
      "analyze_custom_prompt": "自定义提示词分析"
    },
    "sandbox": {
      "started": "沙箱已启动",
      "start_failed": "沙箱启动失败",
      "baseline_sast": "基线静态扫描"
    },
    "user": {
      "create": "创建用户",
      "update": "更新用户",
      "update_me": "更新个人资料",
      "delete": "删除用户",
      "toggle_status": "切换用户状态",
      "approve": "审批用户"
    },
    "project": {
      "create": "创建项目",
      "update": "更新项目",
      "delete": "删除项目",
      "restore": "还原项目",
      "delete_permanent": "永久删除项目",
      "upload_zip": "上传项目 ZIP",
      "delete_zip": "删除项目 ZIP"
    },
    "member": {
      "add": "添加项目成员",
      "update": "更新项目成员",
      "remove": "移除项目成员"
    },
    "config": {
      "update_system_settings": "更新系统配置",
      "update_user_settings": "更新个人配置",
      "reset_user_settings": "重置个人配置",
      "create_llm_profile": "创建模型配置",
      "update_llm_profile": "更新模型配置",
      "delete_llm_profile": "删除模型配置",
      "test_llm": "测试模型连接"
    },
    "database": {
      "import": "导入数据",
      "clear": "清空数据"
    },
    "prompt": {
      "create": "创建提示词模板",
      "update": "更新提示词模板",
      "delete": "删除提示词模板",
      "test": "测试提示词模板",
      "set_default": "设置默认提示词模板"
    },
    "rule_set": {
      "create": "创建规则集",
      "update": "更新规则集",
      "delete": "删除规则集",
      "import": "导入规则集"
    },
    "rule": {
      "create": "创建审计规则",
      "update": "更新审计规则",
      "delete": "删除审计规则",
      "toggle": "启停审计规则"
    },
    "finding": {
      "update": "更新漏洞处置",
      "translate": "翻译漏洞信息"
    },
    "ssh_key": {
      "generate": "生成 SSH 密钥",
      "delete": "删除 SSH 密钥",
      "test": "测试 SSH 连接",
      "clear_known_hosts": "清空 known_hosts"
    },
    "runtime": {
      "container_start": "启动容器",
      "container_stop": "停止容器",
      "container_restart": "重启容器"
    },
    "api": {
      "get": "API 请求",
      "post": "API 请求",
      "put": "API 请求",
      "patch": "API 请求",
      "delete": "API 请求"
    }
  }
};