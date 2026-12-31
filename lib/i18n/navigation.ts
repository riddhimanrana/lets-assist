import type { Locale } from "./locale";

export const languageNames: Record<Locale, string> = {
  en: "English",
  es: "Español",
  zh: "简体中文",
};

const en = {
  landmarks: {
    Primary: "Primary",
    Footer: "Footer",
    "Legal and policies": "Legal and policies",
  },
  language: "Language",
  skip: "Skip to content",
  home: "Home",
  sections: "Home sections",
  projects: "Upcoming projects",
  organizations: "Connected organizations",
  faq: "FAQ",
  login: "Login",
  createAccount: "Create account",
  menu: "Menu",
  openMenu: "Open menu",
  closeMenu: "Close menu",
  loadingAccount: "Loading account",
  features: {
    journey: {
      title: "Volunteer journey",
      description:
        "Browse opportunities, confirm attendance, and earn certificates.",
    },
    tooling: {
      title: "Organization tooling",
      description:
        "Role-based member management, certified reports, and QR verification.",
    },
    checkIn: {
      title: "QR check-in",
      description: "Record attendance at your volunteer event.",
    },
    testimonials: {
      title: "Community feedback",
      description: "Read feedback from teachers and local groups.",
    },
  },
  appearance: "Appearance",
  toggleTheme: "Toggle theme",
  themes: {
    light: { name: "Light", action: "Use light theme" },
    dark: { name: "Dark", action: "Use dark theme" },
    system: { name: "System", action: "Use system theme" },
  },
  feedback: "Send feedback",
  donate: "Donate",
  footer: {
    logo: "letsassist Logo",
    trustedMember: "Trusted member",
    privacy: "Privacy",
    terms: "Terms",
    help: "Help",
    contact: "Contact",
    acknowledgements: "Acknowledgements",
    email: "Email",
    rights: ". All rights reserved.",
    status: {
      operational: "Operational",
      degraded: "Degraded",
      outage: "Outage",
      unknown: "Checking",
    },
    systemStatus: (status: string) => `System status: ${status}`,
    statusInfo: "Current system status based on our latest checks.",
  },
};

export const navigation: Record<Locale, typeof en> = {
  en,
  es: {
    landmarks: {
      Primary: "Principal",
      Footer: "Pie de página",
      "Legal and policies": "Información legal y políticas",
    },
    language: "Idioma",
    skip: "Saltar al contenido",
    home: "Inicio",
    sections: "Secciones de inicio",
    projects: "Próximos proyectos",
    organizations: "Organizaciones",
    faq: "Preguntas frecuentes",
    login: "Iniciar sesión",
    createAccount: "Crear cuenta",
    menu: "Menú",
    openMenu: "Abrir menú",
    closeMenu: "Cerrar menú",
    loadingAccount: "Cargando cuenta",
    features: {
      journey: {
        title: "Cómo ser voluntario",
        description:
          "Busca oportunidades, confirma tu asistencia y obtén certificados.",
      },
      tooling: {
        title: "Herramientas para organizaciones",
        description:
          "Gestiona los roles de los miembros, genera informes certificados y verifica la asistencia con códigos QR.",
      },
      checkIn: {
        title: "Registro con código QR",
        description: "Registra la asistencia en tu evento de voluntariado.",
      },
      testimonials: {
        title: "Opiniones de la comunidad",
        description: "Lee las opiniones de docentes y grupos locales.",
      },
    },
    appearance: "Apariencia",
    toggleTheme: "Cambiar tema",
    themes: {
      light: { name: "Claro", action: "Usar tema claro" },
      dark: { name: "Oscuro", action: "Usar tema oscuro" },
      system: { name: "Sistema", action: "Usar tema del sistema" },
    },
    feedback: "Enviar comentarios",
    donate: "Donar",
    footer: {
      logo: "Logotipo de Let's Assist",
      trustedMember: "Miembro de confianza",
      privacy: "Privacidad",
      terms: "Términos",
      help: "Ayuda",
      contact: "Contacto",
      acknowledgements: "Agradecimientos",
      email: "Correo electrónico",
      rights: ". Todos los derechos reservados.",
      status: {
        operational: "En servicio",
        degraded: "Servicio limitado",
        outage: "Sin servicio",
        unknown: "Comprobando",
      },
      systemStatus: (status) => `Estado del sistema: ${status}`,
      statusInfo: "Estado del sistema según las últimas comprobaciones.",
    },
  },
  zh: {
    landmarks: {
      Primary: "主导航",
      Footer: "页脚",
      "Legal and policies": "法律与政策",
    },
    language: "语言",
    skip: "跳到主要内容",
    home: "首页",
    sections: "首页栏目",
    projects: "即将开始的项目",
    organizations: "合作组织",
    faq: "常见问题",
    login: "登录",
    createAccount: "创建账号",
    menu: "菜单",
    openMenu: "打开菜单",
    closeMenu: "关闭菜单",
    loadingAccount: "正在加载账号",
    features: {
      journey: {
        title: "志愿服务流程",
        description: "浏览志愿服务机会，确认出席并获得证书。",
      },
      tooling: {
        title: "组织管理工具",
        description: "按角色管理成员，生成认证报告并通过二维码核实出勤情况。",
      },
      checkIn: {
        title: "扫码签到",
        description: "记录志愿活动的出勤情况。",
      },
      testimonials: {
        title: "社区反馈",
        description: "看看教师和当地团体怎么说。",
      },
    },
    appearance: "外观",
    toggleTheme: "切换主题",
    themes: {
      light: { name: "浅色", action: "使用浅色主题" },
      dark: { name: "深色", action: "使用深色主题" },
      system: { name: "跟随系统", action: "跟随系统主题" },
    },
    feedback: "提交反馈",
    donate: "捐款",
    footer: {
      logo: "Let's Assist 标志",
      trustedMember: "受信任的成员",
      privacy: "隐私政策",
      terms: "使用条款",
      help: "帮助",
      contact: "联系我们",
      acknowledgements: "致谢",
      email: "电子邮件",
      rights: "。保留所有权利。",
      status: {
        operational: "运行正常",
        degraded: "部分服务受限",
        outage: "服务中断",
        unknown: "正在检查",
      },
      systemStatus: (status) => `系统状态：${status}`,
      statusInfo: "根据最近的检查结果显示当前系统状态。",
    },
  },
};
