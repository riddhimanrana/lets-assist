import { QRCode } from "react-qrcode-logo";
import type {
  AttendanceSheetBlock,
  AttendanceSheetLayout,
  AttendanceSheetOptions,
} from "@/lib/attendance/sheet-layout";

export interface PrintableSheet {
  key: string;
  /** Printed sheet code, or null while the sheet is only a preview. */
  code: string | null;
  /** Where the page's QR code sends the organizer's phone. */
  scanUrl: string;
  projectTitle: string;
  sessionLabel: string;
  timezone: string;
  startsAt: string | number;
  endsAt: string | number;
  layout: AttendanceSheetLayout;
}

function sessionDateLines(sheet: PrintableSheet) {
  const start = new Date(sheet.startsAt);
  const end = new Date(sheet.endsAt);
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: sheet.timezone,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: sheet.timezone,
    hour: "numeric",
    minute: "2-digit",
  });
  const zone =
    new Intl.DateTimeFormat("en-US", {
      timeZone: sheet.timezone,
      timeZoneName: "short",
    })
      .formatToParts(start)
      .find((part) => part.type === "timeZoneName")?.value ?? sheet.timezone;
  const sameDay = day.format(start) === day.format(end);
  return {
    date: sameDay
      ? day.format(start)
      : `${day.format(start)} to ${day.format(end)}`,
    time: `${time.format(start)} – ${time.format(end)} ${zone}`,
  };
}

function SheetBlock({
  block,
  options,
}: {
  block: AttendanceSheetBlock;
  options: AttendanceSheetOptions;
}) {
  const visits = options.secondVisit ? 2 : 1;
  const showEmail = block.kind === "blank" && options.emailColumn;
  return (
    <div className="attendance-sheet-block" data-kind={block.kind}>
      {(block.title || block.hint) && (
        <div className="attendance-sheet-block-title">
          {block.title && <strong>{block.title}</strong>}
          {block.hint && <span>{block.hint}</span>}
        </div>
      )}
      <table data-visits={visits} data-email={showEmail ? "true" : "false"}>
        <colgroup>
          <col className="attendance-col-number" />
          <col className="attendance-col-name" />
          {showEmail && <col className="attendance-col-email" />}
          {Array.from({ length: visits * 2 }, (_, index) => (
            <col key={index} className="attendance-col-time" />
          ))}
          <col className="attendance-col-number-end" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">
              {block.kind === "blank" ? "Name (print clearly)" : "Name"}
            </th>
            {showEmail && <th scope="col">Email</th>}
            {Array.from({ length: visits }, (_, index) => (
              <VisitHeadings
                key={index}
                label={visits > 1 ? ` ${index + 1}` : ""}
              />
            ))}
            <th scope="col" aria-hidden="true">
              #
            </th>
          </tr>
        </thead>
        <tbody>
          {block.lines.map((line) => (
            <tr key={line.number}>
              <td className="attendance-cell-number">{line.number}</td>
              <td className="attendance-cell-name">{line.name}</td>
              {showEmail && <td />}
              {Array.from({ length: visits * 2 }, (_, index) => (
                <td key={index} />
              ))}
              {/* Repeating the number beside the time boxes keeps a reader,
                  human or model, on the right line across a wide page. */}
              <td className="attendance-cell-number" aria-hidden="true">
                {line.number}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function VisitHeadings({ label }: { label: string }) {
  return (
    <>
      <th scope="col">Time in{label}</th>
      <th scope="col">Time out{label}</th>
    </>
  );
}

export function PrintableAttendanceSheets({
  sheets,
  options,
}: {
  sheets: PrintableSheet[];
  options: AttendanceSheetOptions;
}) {
  return (
    <div
      className="attendance-print-sheets"
      data-density={options.density}
      data-paper={options.paper}
    >
      {sheets.map((sheet) => {
        const when = sessionDateLines(sheet);
        return sheet.layout.pages.map((page) => (
          <section
            className="attendance-print-page"
            key={`${sheet.key}-${page.pageNumber}`}
            aria-label={`${sheet.sessionLabel}, page ${page.pageNumber} of ${page.pageCount}`}
          >
            <header className="attendance-sheet-header">
              <div className="attendance-sheet-heading">
                <p className="attendance-sheet-brand">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/logo.png" alt="" />
                  <span>Let&apos;s Assist</span>
                  <span className="attendance-sheet-brand-kind">
                    Attendance sheet
                  </span>
                </p>
                <h2>{sheet.projectTitle}</h2>
                <p className="attendance-sheet-session">
                  <strong>{sheet.sessionLabel}</strong> · {when.date}
                </p>
                <p className="attendance-sheet-session">{when.time}</p>
                <p className="attendance-sheet-instruction">
                  Write the time you arrive and the time you leave, with AM or
                  PM. Example: 9:05 AM
                </p>
              </div>
              <div className="attendance-sheet-code">
                <QRCode
                  id={`attendance-qr-${sheet.key}-${page.pageNumber}`}
                  value={sheet.scanUrl}
                  size={264}
                  quietZone={0}
                  ecLevel="M"
                  fgColor="#000000"
                  bgColor="#FFFFFF"
                  style={{ width: "22mm", height: "22mm" }}
                />
                <p className="attendance-sheet-code-text">
                  Sheet {sheet.code ?? "PREVIEW"}
                </p>
                <p className="attendance-sheet-page-number">
                  Page {page.pageNumber} of {page.pageCount}
                </p>
              </div>
            </header>
            <div className="attendance-sheet-body">
              {page.blocks.map((block, index) => (
                <SheetBlock key={index} block={block} options={options} />
              ))}
            </div>
            <footer className="attendance-sheet-footer">
              <span>
                Organizer: when the event ends, scan the QR code and photograph
                every page. Keep this sheet private.
              </span>
              <span>lets-assist.com</span>
            </footer>
          </section>
        ));
      })}
    </div>
  );
}
