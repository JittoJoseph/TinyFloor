import { Logo } from "web-shared/components/app/Logo";

/** The page heading is the linked wordmark only on the home route. */
export function Wordmark() {
  return (
    <span className="tf-wordmark" dir="ltr">
      <Logo size={26} className="size-6 sm:size-[26px]" />
      <span className="sr-only">TinyFloor</span>
      <svg
        aria-hidden="true"
        className="tf-letters"
        viewBox="0 0 143 34"
        width="114"
        height="27"
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path
          strokeWidth="5.35"
          d="M3 6Q11 5 17.2 6M11 6V23M24 13V22Q24 24 26 23M32 12V23M32 17C34 9 43 9 43 16V23M49 12Q49 23 54 23Q60 23 60 12V24C60 32 51 32 48 29M69 23V6Q74 5 82 5M69 15L78 14M88 4V19Q88 23 89.4 23M132.6 12V23M132.6 18Q134 11 140 11"
        />
        <circle cx="24" cy="5.1" r="3.1" stroke="none" fill="currentColor" />
        <path
          transform="translate(1.55 0)"
          strokeWidth="5.15"
          d="M100 11C92 12 92 24 100.7 23.6C109 23.3 108.4 10.3 100 11ZM118.9 11.2C110 9.7 109.5 23.5 117.7 23.6C125 23.6 126.7 12.4 118.9 11.2Z"
        />
      </svg>
    </span>
  );
}
