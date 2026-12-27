import { SiteLink as Link } from "@/lib/i18n/SiteLink";

/**
 * The nav's right side: sign in, and the main ask. The site's pages know
 * nothing of who is signed in; the app does. Both go to the app's front door
 * (/home) in the end: someone signed in lands on their office's floor, and
 * someone new signs up and makes one.
 */
export function HomeNavActions({ signIn, start }: { signIn: string; start: string }) {
  return (
    <div className="flex items-center justify-end gap-1 xl:gap-1.5">
      <Link
        href="/auth"
        className="hidden h-9 items-center whitespace-nowrap rounded-[9px] px-3 text-[14px] font-normal text-foreground/90 transition-colors hover:bg-foreground/[0.05] hover:text-foreground sm:inline-flex"
      >
        {signIn}
      </Link>
      <Link
        href="/home?mode=signup"
        className="tf-start inline-flex h-[34px] items-center whitespace-nowrap rounded-[10px] bg-[#151515] px-3.5 text-[13px] font-medium text-white transition-[background-color,transform] hover:bg-neutral-700 motion-safe:active:scale-[0.98] sm:h-9 sm:px-4 sm:text-[14px]"
      >
        {start}
      </Link>
    </div>
  );
}
