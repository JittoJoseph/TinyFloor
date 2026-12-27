import { Logo } from "web-shared/components/app/Logo";

/** The page heading is the linked wordmark only on the home route. */
export function Wordmark() {
  return (
    <span className="tf-wordmark" dir="ltr">
      <Logo size={26} className="size-6 sm:size-[26px]" />
      <span className="tf-letters" translate="no">TinyFloor</span>
    </span>
  );
}
