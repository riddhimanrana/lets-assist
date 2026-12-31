import type { Locale } from "./locale";

const en = {
  title: "Check your email",
  description:
    "If you receive a verification email from Let's Assist, open the link to confirm your email address.",
  help: "If you don't see the email, check your spam folder or request a new link.",
  invalidTitle: "Invalid Access",
  invalidDescription: "Start from the signup page to create an account.",
  start: "Go to signup",
  resend: "Resend verification email",
  countdown: (seconds: number) => `Resend in ${seconds}s`,
  sending: "Requesting a new link…",
  requested:
    "Check your inbox and spam folder. If a new verification email arrives, use the link in that message.",
  verifyTitle: "Verify before resending",
  verifyDescription:
    "Complete the security check to request a new verification email.",
  submit: "Request a new link",
};

export const verificationCopy = {
  en,
  es: {
    title: "Revisa tu correo",
    description:
      "Si recibes un correo de verificación de Let's Assist, abre el enlace para confirmar tu dirección de correo electrónico.",
    help: "Si no ves el correo, revisa la carpeta de correo no deseado o solicita otro enlace.",
    invalidTitle: "Acceso no válido",
    invalidDescription: "Ve a la página de registro para crear una cuenta.",
    start: "Ir al registro",
    resend: "Reenviar correo de verificación",
    countdown: (seconds) => `Reenviar en ${seconds} s`,
    sending: "Solicitando otro enlace…",
    requested:
      "Revisa tu bandeja de entrada y la carpeta de correo no deseado. Si recibes otro correo de verificación, usa el enlace de ese mensaje.",
    verifyTitle: "Verificación antes del reenvío",
    verifyDescription:
      "Completa la verificación de seguridad para solicitar otro correo de verificación.",
    submit: "Solicitar otro enlace",
  },
  zh: {
    title: "请查收邮件",
    description:
      "如果你收到了 Let's Assist 的验证邮件，请点击邮件中的链接来验证邮箱。",
    help: "如果没看到邮件，请查看垃圾邮件文件夹，或申请新的验证链接。",
    invalidTitle: "无法访问此页面",
    invalidDescription: "请前往注册页面创建账号。",
    start: "前往注册",
    resend: "重新发送验证邮件",
    countdown: (seconds) => `${seconds} 秒后可重新发送`,
    sending: "正在申请新的链接…",
    requested:
      "请查看收件箱和垃圾邮件文件夹。如果收到新的验证邮件，请使用新邮件中的链接。",
    verifyTitle: "重新发送前请先验证",
    verifyDescription: "请完成安全验证，以申请新的验证邮件。",
    submit: "申请新链接",
  },
} satisfies Record<Locale, typeof en>;
