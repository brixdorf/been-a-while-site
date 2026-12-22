// Counts visits with Rybbit, on the live site only: never on localhost or a preview.
if (location.hostname === "beenawhile.romitraj.dev") {
  const script = document.createElement("script");
  script.src = "https://analytics.romitraj.dev/api/script.js?siteId=c556b153b5ba";
  document.head.append(script);
}
