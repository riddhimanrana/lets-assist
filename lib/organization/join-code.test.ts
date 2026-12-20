import { expect, test } from "bun:test";
import {
  normalizeJoinCode,
  organizationJoinPath,
  readJoinInput,
} from "./join-code";

const origin = "https://lets-assist.com";
const id = "ded0c0de-0000-4000-a000-000000000001";

test("a six-digit code keeps its leading zeros through copy, formatting and the QR link", () => {
  for (const code of ["000000", "000001", "019023", "999999"]) {
    for (const sep of ["", " ", "-", " – ", "\n"]) {
      expect(
        normalizeJoinCode(" " + code.slice(0, 3) + sep + code.slice(3) + " "),
      ).toBe(code);
    }
    const target = { code, organizationId: id };
    const link = new URL(organizationJoinPath(target), origin).href;
    expect(readJoinInput(link, origin)).toEqual({ target });
    expect(readJoinInput(code, origin, id)).toEqual({ target });
    expect(readJoinInput(link, origin, "other")).toHaveProperty("error");
    expect(
      readJoinInput(origin + "/organization/join?code=" + code, origin, id),
    ).toEqual({ target });
  }
});

test("class codes, foreign links, email links, ambiguous codes and unexpected shapes never become a join", () => {
  for (const raw of [
    "",
    "12345",
    "1234567",
    "ABCD12",
    "1-2-3-4-5-6",
    "123456xyz",
    "https://another.test/organization/join?code=123456",
    origin + "/organization/join?code=123456&code=654321",
    origin + "/organization/join?org=wrong&code=123456",
    origin + "/organization/join/invite?token=123456",
    origin + "/login?code=123456",
    "https://a@lets-assist.com/organization/join?code=123456",
  ]) {
    expect(readJoinInput(raw, origin)).toHaveProperty("error");
  }
  for (const value of [undefined, null, 123456, ["123456"], {}])
    expect(normalizeJoinCode(value)).toBeNull();
});
