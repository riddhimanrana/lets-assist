import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ProjectFeedSearchField } from "./ProjectFeedSearchField";

test("the feed waits until it can keep a search before accepting typing", () => {
  const html = renderToStaticMarkup(
    <ProjectFeedSearchField searchTerm="" setSearchTerm={() => {}} />,
  );
  expect(html).toMatch(/<input[^>]*readonly=""/i);
});
