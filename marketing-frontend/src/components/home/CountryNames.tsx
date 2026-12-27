import s from "./Daylight.module.css";

const names = [
  "Ecuador",
  "Canada",
  "Brasil",
  "España",
  "México",
  "Indonesia",
  "Pilipinas",
  "भारत",
  "Honduras",
  "United States",
  "مصر",
  "Colombia",
  "Deutschland",
  "Panamá",
  "Portugal",
  "Türkiye",
  "Κύπρος",
  "대한민국",
  "Nederland",
];

// Two equal tracks form a seamless loop. The native checkbox lets people
// pause it as soon as the HTML appears, even before scripts load.
export function CountryNames() {
  const places = names.map((name) => (
    <li key={name}>
      <bdi>{name}</bdi>
    </li>
  ));
  return (
    <>
      <div className={s.places} dir="ltr" data-loop="">
        <div className={s.track}>
          <ul>{places}</ul>
          <ul aria-hidden="true">{places}</ul>
        </div>
      </div>
      <label className={s.pause}>
        <input type="checkbox" aria-label="Pause country animation" />
        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
          <path d="M4 2h3v12H4zM9 2h3v12H9z" />
          <path d="M4 2v12l10-6Z" />
        </svg>
      </label>
    </>
  );
}
