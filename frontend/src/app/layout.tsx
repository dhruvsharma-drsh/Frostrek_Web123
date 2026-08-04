import type { Metadata } from "next";
import { Cormorant_Garamond, Outfit, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { ClientProviders } from "@/components/ClientProviders";

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
  variable: "--font-cormorant",
});

const outfitFont = Outfit({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
  variable: "--font-outfit",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-space",
});

export const metadata: Metadata = {
  title: "Frosty — AI Chatbot for Your Business",
  description: "Frosty deploys intelligent chatbots on your website and WhatsApp.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className={`dark ${cormorant.variable} ${outfitFont.variable} ${spaceGrotesk.variable}`}>
      <body
        className={`${outfitFont.className} antialiased min-h-screen relative`}
        suppressHydrationWarning
      >
        <ClientProviders>{children}</ClientProviders>
      </body>
    </html>
  );
}