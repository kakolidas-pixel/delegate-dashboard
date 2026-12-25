import { Broadcast } from "@/components/crisis/shell/Broadcast";
import { requireEB } from "@/server/web";

export const metadata = { title: "Broadcast Control" };

export default async function BroadcastPage() {
  await requireEB();
  return <Broadcast />;
}
