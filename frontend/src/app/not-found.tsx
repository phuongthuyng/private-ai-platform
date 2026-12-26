import Link from "next/link";
import { Logo } from "@/components/logo";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="flex flex-col items-center gap-4 text-center">
        <Logo />
        <h1 className="text-2xl leading-8">Không tìm thấy trang này</h1>
        <Link href="/" className="font-medium text-brand hover:underline">
          Về trang trò chuyện
        </Link>
      </div>
    </main>
  );
}
