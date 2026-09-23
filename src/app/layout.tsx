import type { Metadata, Viewport } from "next";
import { Suspense, type ReactNode } from "react";
import { Geist, Noto_Sans_SC } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { NavigationProgress } from "@/components/ui/NavigationProgress";
import { isStaging } from "@/lib/env";
import "./globals.css";

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
  display: "swap",
});

const notoSansSc = Noto_Sans_SC({
  variable: "--font-noto-sc",
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#fafaf7",
};

const titlePrefix = isStaging ? "[TEST] " : "";

export const metadata: Metadata = {
  title: { default: `${titlePrefix}Movia`, template: `${titlePrefix}%s · Movia` },
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale === "zh" ? "zh-CN" : "en"} className={`${geist.variable} ${notoSansSc.variable}`}>
      <body>
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
        {isStaging && <div className="pointer-events-none fixed left-1/2 top-0 z-[9999] -translate-x-1/2 rounded-b-md bg-status-danger px-2.5 py-0.5 text-[11px] font-medium leading-4 text-white">测试环境</div>}
      </body>
    </html>
  );
}
