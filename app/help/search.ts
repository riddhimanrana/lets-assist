import { articles, sections, type HelpSection } from "./articles";

export const schoolTopics = [
  {
    id: "schools-csf",
    title: "Chapter CSF workspaces",
    keywords: "DVHS school officer guide adviser",
  },
  {
    id: "schools-students",
    title: "CSF member workflow",
    keywords: "student connect class record link account",
  },
  {
    id: "schools-projects",
    title: "CSF activities and point claims",
    keywords: "service proof signup submit review",
  },
  {
    id: "schools-setup",
    title: "CSF chapter setup",
    keywords: "officer semester imports meetings staff access",
  },
] as const;

const normalize = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{Letter}\d]+/gu, " ")
    .trim();

function indexTopic(
  id: string,
  title: string,
  section: HelpSection,
  text: string,
) {
  return {
    id,
    title,
    section,
    name: normalize(title),
    text: normalize([title, sections[section], text].join(" ")),
  };
}

const topics = [
  ...articles.map((item) =>
    indexTopic(
      item.id,
      item.title,
      item.section,
      ["keywords" in item ? item.keywords : "", ...item.steps].join(" "),
    ),
  ),
  ...schoolTopics.map((item) =>
    indexTopic(item.id, item.title, "schools", item.keywords),
  ),
];

export function resolveHelpTarget(id: string): {
  section: HelpSection;
  topic?: string;
} {
  if (Object.hasOwn(sections, id)) return { section: id as HelpSection };
  const topic = topics.find((item) => item.id === id);
  return topic
    ? { section: topic.section, topic: topic.id }
    : { section: "getting-started" };
}

export function searchHelp(query: string) {
  const phrase = normalize(query.slice(0, 140));
  if (!phrase) return [];
  const words = phrase.split(" ");
  const score = (name: string) =>
    (name.includes(phrase) ? words.length + 1 : 0) +
    words.filter((word) => name.includes(word)).length;
  return topics
    .filter((item) => words.every((word) => item.text.includes(word)))
    .sort(
      (a, b) =>
        score(b.name) - score(a.name) ||
        Number(b.text.includes(phrase)) - Number(a.text.includes(phrase)),
    );
}
