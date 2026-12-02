import { describe, expect, test } from "bun:test";
import {
  detectCandidateAreas,
  type CandidateArea,
} from "./candidate-detection";
import {
  applyConditionalGuardianRequirement,
  backfillLabelledFields,
  belongsToGuardian,
  checkboxSelectableCandidates,
  completeDetection,
  coverageLabels,
  guardianIsAgeConditional,
  labelFieldType,
  type DetectedSignerRole,
  type DetectedWaiverField,
} from "./detection-backfill";
import {
  findLabels,
  type DetectedLabel,
  type WaiverLabelType,
} from "./label-detection";
import type { PdfTextItem } from "./pdf-text-extract";

function textAt(text: string, y: number, x = 54): PdfTextItem {
  return { text, x, y, width: text.length * 5, height: 10, pageIndex: 0 };
}

function label(
  id: string,
  type: WaiverLabelType,
  text: string,
  x: number,
  y: number,
): DetectedLabel {
  return {
    id,
    text,
    normalizedText: text.toLowerCase(),
    type,
    pageIndex: 0,
    rect: { x, y, width: 100, height: 10 },
    confidence: 0.9,
  };
}

function candidate(
  id: string,
  labelId: string,
  typeHint: WaiverLabelType,
  x: number,
  y: number,
): CandidateArea {
  return {
    id,
    pageIndex: 0,
    rect: { x, y, width: 150, height: 14 },
    typeHint,
    nearbyLabelIds: [labelId],
    nearbyLabelTypes: [typeHint],
    score: 0.79,
    source: "right_of_label",
  };
}

const roles: DetectedSignerRole[] = [
  { roleKey: "volunteer", label: "Volunteer", required: true },
  { roleKey: "parent_guardian", label: "Parent/Guardian", required: true },
];

describe("guardian requirement", () => {
  test("an under-18 guardian block makes the guardian optional", () => {
    const text = [
      textAt("Volunteer Signature:", 400),
      textAt("If the volunteer is under 18:", 360),
      textAt("Parent/Guardian Printed Name:", 334),
    ];
    expect(guardianIsAgeConditional(text)).toBe(true);
    const result = applyConditionalGuardianRequirement(roles, text);
    expect(result[0].required).toBe(true);
    expect(result[1]).toMatchObject({ required: false });
    expect(result[1].description).toContain("minor");
  });

  test("other age wording near the guardian also counts", () => {
    for (const phrase of [
      "PARENT OR GUARDIAN (only for participants under the age of 18)",
      "A parent or guardian signs if the participant is a minor.",
      "Participants younger than 18 need a parent's signature.",
    ])
      expect(guardianIsAgeConditional([textAt(phrase, 500)])).toBe(true);
  });

  test("a guardian with no age condition stays required", () => {
    const text = [
      textAt(
        "Every volunteer's parent or guardian must also sign this release.",
        690,
      ),
      textAt("Treat minor injuries with the first-aid kit.", 650),
      textAt("Parent/Guardian Signature:", 475),
    ];
    expect(guardianIsAgeConditional(text)).toBe(false);
    expect(applyConditionalGuardianRequirement(roles, text)).toEqual(roles);
  });

  test("age wording far from any guardian text does not apply", () => {
    const filler = "Bring water, sunscreen and closed shoes. ".repeat(8);
    expect(
      guardianIsAgeConditional([
        textAt("Volunteers under 18 may only sort donations.", 700),
        textAt(filler, 650),
        textAt("Parent/Guardian Signature:", 300),
      ]),
    ).toBe(false);
  });
});

describe("labelled-line backfill", () => {
  const labels = [
    label("vol-sig", "signature", "Volunteer Signature:", 54, 400),
    label(
      "pg-name",
      "parent_guardian",
      "Parent/Guardian Printed Name:",
      54,
      334,
    ),
    label("pg-sig", "parent_guardian", "Parent/Guardian Signature:", 54, 304),
  ];
  const candidates = [
    candidate("c-vol", "vol-sig", "signature", 157, 400),
    candidate("c-pg-name", "pg-name", "printed_name", 207, 334),
    candidate("c-pg-sig", "pg-sig", "signature", 189, 304),
  ];
  const chosen: DetectedWaiverField[] = [
    {
      fieldType: "signature",
      label: "Volunteer Signature:",
      signerRole: "volunteer",
      pageIndex: 0,
      boundingBox: { x: 157, y: 400, width: 240, height: 18 },
      required: true,
    },
    {
      fieldType: "signature",
      label: "Parent/Guardian Signature:",
      signerRole: "parent_guardian",
      pageIndex: 0,
      boundingBox: { x: 189, y: 304, width: 150, height: 18 },
      required: true,
    },
  ];

  test("adds the guardian printed-name line the model skipped, as a name for the guardian", () => {
    const fields = backfillLabelledFields({
      fields: chosen,
      candidates,
      labels,
      checkboxes: [],
      roles,
      defaultRole: "volunteer",
    });
    expect(fields).toHaveLength(3);
    expect(fields[2]).toMatchObject({
      fieldType: "name",
      label: "Parent/Guardian Printed Name:",
      signerRole: "parent_guardian",
      required: false,
      boundingBox: { x: 207, y: 334 },
    });
  });

  test("adds a photo-release checkbox but not a box with only a word beside it", () => {
    const fields = backfillLabelledFields({
      fields: chosen,
      candidates: [],
      labels,
      checkboxes: [
        {
          id: "checkbox:0:56:468",
          pageIndex: 0,
          rect: { x: 56, y: 468, width: 11, height: 11 },
          label: "I give permission for photos of me to be used.",
          source: "drawn_box",
        },
        {
          id: "checkbox:0:56:200",
          pageIndex: 0,
          rect: { x: 56, y: 200, width: 11, height: 11 },
          label: "Yes",
          source: "drawn_box",
        },
      ],
      roles,
      defaultRole: "volunteer",
    });
    expect(fields.slice(2)).toEqual([
      expect.objectContaining({
        fieldType: "checkbox",
        signerRole: "volunteer",
        required: false,
        label: "I give permission for photos of me to be used.",
      }),
    ]);
  });

  test.each([false, true])(
    "backfills only the missing volunteer signature on a shared row (guardian first: %p)",
    (guardianFirst) => {
      const volunteerX = guardianFirst ? 340 : 40;
      const guardianX = guardianFirst ? 40 : 340;
      const textItems = [
        textAt("Volunteer signature:", 500, volunteerX),
        textAt("Parent/Guardian signature:", 500, guardianX),
        textAt("Date:", 500, volunteerX + 210),
        textAt("Date:", 500, guardianX + 210),
      ];
      const labels = findLabels(textItems);
      const candidates = detectCandidateAreas(textItems, labels);
      const guardian = labels.find(
        (entry) => entry.type === "parent_guardian",
      )!;
      const selected = candidates.find((entry) =>
        entry.nearbyLabelIds.includes(guardian.id),
      )!;
      const guardianField = { ...chosen[1], boundingBox: selected.rect };
      const { fields } = completeDetection({
        fields: [guardianField],
        candidates,
        labels,
        textItems,
        roles,
        defaultRole: "volunteer",
        checkboxes: [],
      });
      expect(fields.filter((field) => field.fieldType === "signature")).toEqual(
        [
          guardianField,
          expect.objectContaining({
            label: "Volunteer signature:",
            signerRole: "volunteer",
          }),
        ],
      );
      const dates = fields
        .filter((field) => field.fieldType === "date")
        .sort((a, b) => a.boundingBox.x - b.boundingBox.x);
      expect(dates.map((field) => field.signerRole)).toEqual(
        guardianFirst
          ? ["parent_guardian", "volunteer"]
          : ["volunteer", "parent_guardian"],
      );
    },
  );

  test("role ordering does not move the volunteer's backfilled field to the guardian", () => {
    const fields = backfillLabelledFields({
      fields: [],
      candidates: [candidates[0]],
      labels,
      checkboxes: [],
      roles: [roles[1], roles[0]],
      defaultRole: roles[1].roleKey,
    });
    expect(fields[0].signerRole).toBe("volunteer");
  });

  test("a generic signature can follow a split guardian heading only in the same column", () => {
    const heading = label(
      "parent",
      "parent_guardian",
      "Parent / Guardian",
      36,
      550,
    );
    const near = label("near", "signature", "Signature:", 142, 551);
    const far = label("far", "signature", "Signature:", 350, 550);
    expect(belongsToGuardian(near, [far, near, heading])).toBe(true);
    expect(belongsToGuardian(far, [far, near, heading])).toBe(false);
    expect(belongsToGuardian(far, [heading, far])).toBe(false);
  });

  test("two-column guardian lines go to the guardian through their heading", () => {
    const heading = label(
      "pg-head",
      "parent_guardian",
      "PARENT OR GUARDIAN",
      320,
      630,
    );
    const plain = label("pg-col-sig", "signature", "Signature:", 320, 530);
    const volunteerColumn = label(
      "vol-col-sig",
      "signature",
      "Signature:",
      54,
      530,
    );
    expect(belongsToGuardian(plain, [heading, plain, volunteerColumn])).toBe(
      true,
    );
    expect(
      belongsToGuardian(volunteerColumn, [heading, plain, volunteerColumn]),
    ).toBe(false);
    const sameRowDate = label("pg-date", "date", "Date:", 420, 304);
    expect(belongsToGuardian(sameRowDate, labels)).toBe(true);
    expect(
      belongsToGuardian(label("vol-date", "date", "Date:", 420, 400), labels),
    ).toBe(false);
  });
});

test("a bare guardian section heading never becomes a field", () => {
  const heading = label(
    "pg-head",
    "parent_guardian",
    "PARENT / GUARDIAN",
    54,
    535,
  );
  expect(labelFieldType(heading)).toBeNull();
  const fields = backfillLabelledFields({
    fields: [],
    candidates: [candidate("c-head", "pg-head", "parent_guardian", 173, 535)],
    labels: [heading],
    checkboxes: [],
    roles,
    defaultRole: "volunteer",
  });
  expect(fields).toEqual([]);
  // It still counts toward signature coverage as before.
  expect(coverageLabels([heading], [])).toEqual([
    { type: "parent_guardian", pageIndex: 0 },
  ]);
});

describe("coverage labels", () => {
  test("guardian labels count as the field they ask for, and checkboxes count", () => {
    expect(
      labelFieldType({
        type: "parent_guardian",
        text: "Parent/Guardian Printed Name:",
      }),
    ).toBe("name");
    expect(
      labelFieldType({
        type: "parent_guardian",
        text: "Parent/Guardian Signature:",
      }),
    ).toBe("signature");
    expect(
      coverageLabels(
        [
          label("a", "printed_name", "Volunteer Full Name:", 54, 564),
          label(
            "b",
            "parent_guardian",
            "Parent/Guardian Printed Name:",
            54,
            334,
          ),
        ],
        [
          {
            id: "checkbox:0:1:1",
            pageIndex: 0,
            rect: { x: 1, y: 1, width: 10, height: 10 },
            label: "I consent to photos",
            source: "drawn_box",
          },
        ],
      ),
    ).toEqual([
      { type: "printed_name", pageIndex: 0 },
      { type: "printed_name", pageIndex: 0 },
      { type: "checkbox", pageIndex: 0 },
    ]);
  });
});

test("the combined pass makes the guardian optional and fills its skipped name line", () => {
  const result = completeDetection({
    fields: [],
    roles,
    textItems: [
      textAt("If the volunteer is under 18:", 360),
      textAt("Parent/Guardian Printed Name:", 334),
    ],
    candidates: [candidate("c-pg-name", "pg-name", "printed_name", 207, 334)],
    labels: [
      label(
        "pg-name",
        "parent_guardian",
        "Parent/Guardian Printed Name:",
        54,
        334,
      ),
    ],
    checkboxes: [],
    defaultRole: "volunteer",
  });
  expect(result.roles[1].required).toBe(false);
  expect(result.fields).toEqual([
    expect.objectContaining({
      fieldType: "name",
      signerRole: "parent_guardian",
    }),
  ]);
  expect(
    checkboxSelectableCandidates([
      {
        id: "checkbox:0:1:1",
        pageIndex: 0,
        rect: { x: 1, y: 1, width: 10, height: 10 },
        label: "I consent to photos",
        source: "glyph",
      },
    ]),
  ).toEqual([
    expect.objectContaining({
      typeHint: "checkbox",
      source: "checkbox",
      required: false,
    }),
  ]);
});
