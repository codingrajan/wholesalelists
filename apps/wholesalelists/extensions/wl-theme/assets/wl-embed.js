// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// WholesaleLists storefront script (D-040). S0 stub: reads its config and marks the document so
// the S6b selector work has a hook to test against. It changes nothing a shopper can see.
(() => {
  const node = document.getElementById("wl-embed-config");
  if (!node) return;
  document.documentElement.dataset.wlEmbed = "loaded";
})();
