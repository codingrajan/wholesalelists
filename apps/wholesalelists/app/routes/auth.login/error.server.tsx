// SPDX-License-Identifier: Apache-2.0 AND MIT
// Based on the Shopify app template, Copyright 2025-present, Shopify Inc. (MIT, licenses/shopify-app-template-MIT.txt)
// Changes Copyright 2026 Rajan Agarwal
import type { LoginError } from "@shopify/shopify-app-react-router/server";
import { LoginErrorType } from "@shopify/shopify-app-react-router/server";

interface LoginErrorMessage {
  shop?: string;
}

export function loginErrorMessage(loginErrors: LoginError): LoginErrorMessage {
  if (loginErrors?.shop === LoginErrorType.MissingShop) {
    return { shop: "Please enter your shop domain to log in" };
  }
  if (loginErrors?.shop === LoginErrorType.InvalidShop) {
    return { shop: "Please enter a valid shop domain to log in" };
  }

  return {};
}
