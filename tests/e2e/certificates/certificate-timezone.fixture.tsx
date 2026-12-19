import { createRoot } from "react-dom/client";
import { PrintCertificate } from "../../../app/certificates/[id]/_components/PrintCertificate";
import { CertificatePrint } from "../../../app/certificates/_components/CertificatePrint";
import { certificatePreview } from "../../../app/certificates/_components/certificate-hours";

import { certificate, user } from "./certificate-timezone-data";
createRoot(document.getElementById("root")!).render(
  <main className="bg-background text-foreground mx-auto grid max-w-3xl gap-6 p-6">
    <PrintCertificate data={{ ...certificate, durationText: "1 hour" }} />
    <CertificatePrint
      records={[
        certificatePreview({
          ...certificate,
          credited_minutes: 60,
          projects: { project_timezone: null },
        }),
      ]}
      user={user}
      minutes={60}
    />
    <button onClick={() => window.print()}>Print all certificates</button>
  </main>,
);
