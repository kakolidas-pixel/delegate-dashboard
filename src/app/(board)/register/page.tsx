import { Register } from "@/components/proceedings/Register";
import { requireEB } from "@/server/web";

export const metadata = { title: "Delegation Register" };

export default async function RegisterPage() {
  await requireEB();
  return <Register />;
}
