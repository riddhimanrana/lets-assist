import { receiveTestCheckout } from "@/lib/payments/organization/webhook";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return receiveTestCheckout(request);
}
