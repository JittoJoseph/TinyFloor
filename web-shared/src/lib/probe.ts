/**
 * What bots scan every site for: server-side scripts and configs (`.php`,
 * `.env`, `.git`), WordPress, CGI and admin tools, and paths we don't serve
 * at all (`/api`, the filesystem). None of it exists here.
 */
export const PROBE =
  /(^|\/)\.(?!well-known\/)[^/]|\.(php\d?|phtml|asp|aspx|jsp|cgi|pl|env|ini|cfg|conf|bak|old|swp|sql|sqlite|db|log|ya?ml|toml|sh|py|rb)(\/|$)|^\/(wp-[^/]*|wordpress|cgi-bin|vendor|phpmyadmin|pma|api|var|etc|proc|boaform|actuator|autodiscover|owa|ecp|remote|solr|console|_ignition|telescope)(\/|$)/i;
