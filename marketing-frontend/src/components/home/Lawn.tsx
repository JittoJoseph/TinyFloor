import { useTranslations } from "next-intl";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import s from "./Daylight.module.css";

export function Actions() {
  const t = useTranslations("homepage.hero");
  return (
    <div className={s.actions}>
      <Link className={`${s.primary} tf-button tf-ink`} href="/create">
        <span>{t("cta")}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          width="18"
          height="18"
        >
          <path d="M2 9h13M10 4l5 5-5 5" />
        </svg>
      </Link>
      <Link className={s.demo} href="/lobby">
        <svg
          className={s.door}
          aria-hidden="true"
          viewBox="0 0 22 22"
          width="21"
          height="21"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path className={s.light} stroke="none" fill="#ffd172" d="M6 5h10v12l4 3H3l3-3Z" />
          <path d="M2 17h18M6 17V5h9q1 0 1 1v11" />
          <g>
            <path fill="white" d="M6 5 13 3v16l-7-2Z" />
            <circle cx="11" cy="11" r=".85" fill="currentColor" stroke="none" />
          </g>
        </svg>
        {t("lobby")}
      </Link>
    </div>
  );
}

export function DaylightClosing() {
  const t = useTranslations("homepage.closing");
  return (
    <section id="invites" className={s.closing}>
      <div className={s.intro}>
        <h2>
          {t("title")} {t("muted")}
        </h2>
        <p>{t("note")}</p>
        <Actions />
      </div>
    </section>
  );
}
