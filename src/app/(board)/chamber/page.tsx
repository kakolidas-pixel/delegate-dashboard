import { Chamber } from "@/components/proceedings/Chamber";
import { requireEB } from "@/server/web";

export const metadata = { title: "The Chamber" };

export default async function ChamberPage() {
  await requireEB();
  return <Chamber />;
}
