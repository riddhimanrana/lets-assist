import { expect, test } from "bun:test";
import { render } from "react-email";
import AnonymousSignupConfirmation from "./anonymous-signup-confirmation";

const inboxOnly = "https://lets-assist.com/anonymous/guest?token=fixture";
const confirm = "https://lets-assist.com/anonymous/guest/confirm?token=fixture";
const fixture = {
  confirmationUrl: confirm,
  anonymousProfileUrl: inboxOnly,
  projectName: "Unlisted fixture project",
  userName: "Fixture Scout",
  projectDate: "January 9",
  projectTime: "8 AM",
  slotLabel: "Fixture shift",
};

test("immediate receipt omits private project details and links to guest profile", async () => {
  const html = await render(
    <AnonymousSignupConfirmation
      {...fixture}
      alreadyConfirmed
      minimalReceipt
    />,
  );
  expect(html).toContain("Your signup is confirmed");
  expect(html).toContain(inboxOnly);
  expect(html).toContain("Linking is optional");
  expect(html).not.toContain(confirm);
  expect(html).not.toContain(fixture.projectName);
  expect(html).not.toContain(fixture.userName);
  expect(html).not.toContain(fixture.slotLabel);
});

test("a verification-required signup still links to confirmation", async () => {
  const html = await render(<AnonymousSignupConfirmation {...fixture} />);
  expect(html).toContain("Confirm your signup");
  expect(html).toContain(confirm);
  expect(html).toContain(fixture.projectName);
});

test("a multi-shift email asks the guest to review the pending selection", async () => {
  const html = await render(
    <AnonymousSignupConfirmation {...fixture} selectedSlotCount={3} />,
  );
  expect(html).toContain("Review shifts");
  expect(html).toContain("then choose Confirm signup");
  expect(html).not.toContain("will activate all");
});
