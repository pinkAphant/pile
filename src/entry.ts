const search = new URLSearchParams(location.search);
if (["workshop", "room", "pair", "seat"].some((key) => search.has(key))) {
  document.title = "Pile — 3D Workshop";
  void import("./main");
} else {
  void import("./pile/Game");
}
