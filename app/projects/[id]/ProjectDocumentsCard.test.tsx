import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectDocumentsCard } from "./ProjectDocumentsCard";

test("preview and download wait for hydration on the project page", () => {
  const name = "Fictional guide.pdf";
  const markup = renderToStaticMarkup(
    <ProjectDocumentsCard
      documents={[
        {
          name,
          originalName: name,
          type: "application/pdf",
          size: 10,
          url: "/guide.pdf",
        },
      ]}
      onPreview={() => {}}
    />,
  );
  for (const action of ["Preview", "Download"]) {
    const button = markup
      .match(/<button\b[^>]*>/g)
      ?.find((tag) => tag.includes(`aria-label="${action} ${name}"`));
    expect(button).toBeDefined();
    expect(button).toContain('disabled=""');
  }
});
