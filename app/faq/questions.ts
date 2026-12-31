import type { Locale } from "@/lib/i18n/locale";

type Faq = {
  title: string;
  description: string;
  questions: [string, string][];
  more: string;
  contact: string;
  explore: string;
};

export const faqCopy: Record<Locale, Faq> = {
  en: {
    title: "Frequently asked questions",
    description:
      "Find out how to join a volunteer project, check in at an event and get credit for your hours.",
    questions: [
      [
        "What is Let’s Assist?",
        "Let's Assist connects volunteers with schools, clubs and nonprofits. You can find a project and sign up for a shift. Organizers can record attendance and confirm how many hours you served.",
      ],
      [
        "How is this different from SignupGenius?",
        "The signup list also serves as the attendance roster. Organizers can review check-ins and checkouts, then publish verified hours so volunteers can download certificates.",
      ],
      [
        "How do I find a project?",
        "Open Volunteer Projects and filter by date or location. If an event is missing, ask the organizer for a direct link. Some projects are unlisted or open only to members.",
      ],
      [
        "How do I check in and out?",
        "Follow the organizer's instructions at the event. If they use a QR code, scan it when you arrive and again when you leave. Tell the organizer if you miss a scan so they can review your times.",
      ],
      [
        "Why can't I see my certificate yet?",
        "The organizer needs to review attendance and publish your hours first. If your hours are missing, contact the organizer with the project name, shift and date.",
      ],
      [
        "Can I use Let’s Assist for school service requirements?",
        "Your school or chapter decides which hours count. Check its rules before you volunteer and ask whether it accepts a certificate or an hours report.",
      ],
      [
        "How do organizations get started?",
        "Create a project, add the available shifts and share the signup link with volunteers. After the event, review the attendance list before publishing hours.",
      ],
    ],
    more: "Still have a question?",
    contact: "Contact support",
    explore: "Explore projects",
  },
  es: {
    title: "Preguntas frecuentes",
    description:
      "Aprende a inscribirte en un proyecto, registrar tu asistencia y obtener un certificado de tus horas de voluntariado.",
    questions: [
      [
        "¿Qué es Let's Assist?",
        "Let's Assist conecta a las personas que quieren ayudar con escuelas, clubes y organizaciones sin fines de lucro. Puedes buscar un proyecto e inscribirte en un turno. Quien organiza la actividad puede registrar tu asistencia y confirmar tus horas.",
      ],
      [
        "¿En qué se diferencia de SignupGenius?",
        "La lista de inscripciones también sirve para registrar la asistencia. Tras revisar las entradas y salidas, los organizadores publican las horas verificadas para que puedas descargar tu certificado.",
      ],
      [
        "¿Cómo encuentro un proyecto?",
        "Abre la lista de proyectos de voluntariado y filtra por fecha o ubicación. Si no ves una actividad, pide el enlace a quien la organiza. Algunos proyectos solo se comparten por enlace o están reservados para miembros.",
      ],
      [
        "¿Cómo registro mi entrada y mi salida?",
        "Sigue las indicaciones del equipo al llegar. Si usan un código QR, escanéalo al entrar y de nuevo al salir. Si se te olvida hacerlo, avisa al equipo para que revise tu horario.",
      ],
      [
        "¿Por qué todavía no veo mi certificado?",
        "Primero tienen que revisar la asistencia y publicar tus horas. Si faltan horas, comunícate con quien organiza la actividad e indica el nombre del proyecto, el turno y la fecha.",
      ],
      [
        "¿Cuentan estas horas para mi escuela?",
        "Tu escuela o asociación decide qué horas acepta. Antes de inscribirte, consulta los requisitos y pregunta si puedes presentar un certificado o un informe de horas.",
      ],
      [
        "¿Cómo puede empezar mi organización?",
        "Crea un proyecto, añade los turnos disponibles y comparte el enlace de inscripción. Después de la actividad, revisa la lista de asistencia antes de publicar las horas.",
      ],
    ],
    more: "¿Tienes otra pregunta?",
    contact: "Contactar con soporte",
    explore: "Explorar proyectos",
  },
  zh: {
    title: "常见问题",
    description:
      "了解如何报名参加志愿服务、在活动现场签到和签退，以及如何获取服务时长证明。",
    questions: [
      [
        "Let's Assist 是什么？",
        "Let's Assist 帮助志愿者找到学校、社团和公益组织发起的活动。你可以查找项目、选择班次并报名。组织者可以记录出勤情况，核实服务时长。",
      ],
      [
        "它和 SignupGenius 有什么区别？",
        "报名名单也可以用来记录出勤。组织者核对签到和签退时间并发布服务时长后，志愿者就可以下载证书。",
      ],
      [
        "如何查找志愿服务项目？",
        "打开项目列表，按日期或地点筛选。如果找不到某项活动，可以向组织者索取链接。有些项目仅通过链接分享，或只对成员开放。",
      ],
      [
        "如何签到和签退？",
        "请按照现场工作人员的指引操作。如果活动使用二维码，请在到达和离开时各扫码一次。如果忘记扫码，请联系组织者核对时间。",
      ],
      [
        "为什么还看不到证书？",
        "组织者需要先核对出勤记录并发布服务时长。如果记录有遗漏，请联系组织者，并提供项目名称、班次和日期。",
      ],
      [
        "这些时长能计入学校要求的志愿服务时长吗？",
        "是否认可由学校或社团决定。请在报名前确认具体要求，了解能否提交证书或服务时长报告。",
      ],
      [
        "我们的组织如何开始使用？",
        "创建项目，添加可报名的班次，再把报名链接发给志愿者。活动结束后，请先核对出勤记录，再发布服务时长。",
      ],
    ],
    more: "还有其他问题？",
    contact: "联系支持团队",
    explore: "浏览项目",
  },
};
