/** A paper-only entry can become a signup in a single transaction. Check both
 * reads describe the same set of paper identities before displaying them. */
export async function loadHoursRoster<
  Signup,
  Paper extends { id: string },
>(source: {
  readPaperEntries: () => Promise<Paper[]>;
  readSignups: () => Promise<Signup[]>;
  readPaperIds: () => Promise<{ id: string }[]>;
}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const paperEntries = await source.readPaperEntries();
    const signups = await source.readSignups();
    if (!paperEntries.length) return { signups, paperEntries };
    const ids = await source.readPaperIds();
    if (
      ids.length === paperEntries.length &&
      ids.every((row, index) => row.id === paperEntries[index].id)
    )
      return { signups, paperEntries };
  }
  throw new Error("Paper attendance changed while loading the Hours roster");
}
