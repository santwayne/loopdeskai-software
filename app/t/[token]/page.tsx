import type { Metadata, Viewport } from "next";
import { TableMenu } from "@/components/table-menu";

export const metadata: Metadata = { title: "Menu", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

/** /t/<token>: the QR on a restaurant table. Menu, cart and order from the phone; no app, no login. */
export default async function TablePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <TableMenu token={token} />;
}
