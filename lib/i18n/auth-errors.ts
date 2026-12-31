import type { Locale } from "./locale";

// The shared schemas and signup action return English strings, including
// multiple password suggestions joined with a space.
const messages: Record<string, Record<Exclude<Locale, "en">, string>> = {
  "Invalid email address": {
    es: "Ingresa una dirección de correo electrónico válida.",
    zh: "请输入有效的邮箱地址。",
  },
  "Password is required": {
    es: "Ingresa tu contraseña.",
    zh: "请输入密码。",
  },
  "Full name must be at least 3 characters": {
    es: "El nombre completo debe tener al menos 3 caracteres.",
    zh: "姓名至少需要 3 个字符。",
  },
  "Password must be at least 8 characters": {
    es: "La contraseña debe tener al menos 8 caracteres.",
    zh: "密码至少需要 8 个字符。",
  },
  "Password must include at least one letter": {
    es: "La contraseña debe incluir al menos una letra de la A a la Z.",
    zh: "密码必须包含至少一个英文字母。",
  },
  "Password must include at least one number": {
    es: "La contraseña debe incluir al menos un número.",
    zh: "密码必须包含至少一个数字。",
  },
  "Use a longer password.": {
    es: "Usa una contraseña más larga.",
    zh: "请使用更长的密码。",
  },
  "Include uppercase and lowercase letters, numbers, and symbols.": {
    es: "Incluye mayúsculas, minúsculas, números y símbolos.",
    zh: "请使用大小写字母、数字和符号。",
  },
  "This password is commonly used or compromised. Choose a different one.": {
    es: "Esta contraseña es muy común o se ha filtrado. Elige otra.",
    zh: "这个密码过于常见或已泄露，请换一个密码。",
  },
  "Choose a password you have not used before.": {
    es: "Elige una contraseña que no hayas usado antes.",
    zh: "请选择一个以前没用过的密码。",
  },
  "Choose a stronger password.": {
    es: "Elige una contraseña más segura.",
    zh: "请使用更安全的密码。",
  },
  "Complete the security check, then try again.": {
    es: "Completa la verificación de seguridad y vuelve a intentarlo.",
    zh: "请完成安全验证后重试。",
  },
  "Unable to complete registration. Please try again or contact support.": {
    es: "No pudimos completar el registro. Inténtalo de nuevo o contacta con el equipo de soporte.",
    zh: "无法完成注册，请重试或联系支持团队。",
  },
  "Email not confirmed": {
    es: "Verifica tu correo electrónico antes de iniciar sesión.",
    zh: "请先验证邮箱再登录。",
  },
  "Request rate limit reached": {
    es: "Has hecho demasiados intentos. Espera un momento y vuelve a intentarlo.",
    zh: "尝试次数过多，请稍后再试。",
  },
};

export function authErrorMessage(locale: Locale, message?: string) {
  if (locale === "en" || !message) return message;
  if (Object.hasOwn(messages, message)) return messages[message][locale];

  const translated: string[] = [];
  let rest = message;
  while (rest) {
    const suggestion = Object.keys(messages).find(
      (key) => rest === key || rest.startsWith(key + " "),
    );
    if (!suggestion) return message;
    translated.push(messages[suggestion][locale]);
    rest = rest.slice(suggestion.length).trimStart();
  }
  return translated.join(locale === "zh" ? "" : " ");
}
