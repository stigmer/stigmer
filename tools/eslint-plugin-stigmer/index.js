"use strict";

const coloursFromTokens = require("./rules/colours-from-tokens");
const noHandrolledButton = require("./rules/no-handrolled-button");
const noHandrolledCodeBlock = require("./rules/no-handrolled-code-block");
const noHandrolledDialog = require("./rules/no-handrolled-dialog");
const noHandrolledField = require("./rules/no-handrolled-field");
const noFillTokenText = require("./rules/no-fill-token-text");
const noHardcodedBackdrop = require("./rules/no-hardcoded-backdrop");
const noLiteralDomIds = require("./rules/no-literal-dom-ids");
const noMainTokensInSidebar = require("./rules/no-main-tokens-in-sidebar");
const noNativeTitle = require("./rules/no-native-title");
const noSpaceBetween = require("./rules/no-space-between");
const noTokenOpacityModifiers = require("./rules/no-token-opacity-modifiers");
const requireListReset = require("./rules/require-list-reset");
const requireLoadingRegion = require("./rules/require-loading-region");
const requireTextMargin = require("./rules/require-text-margin");
const sdkImportBoundaries = require("./rules/sdk-import-boundaries");
const textSizeFromScale = require("./rules/text-size-from-scale");

const plugin = {
  meta: {
    name: "eslint-plugin-stigmer",
    version: "0.0.0",
  },
  rules: {
    "colours-from-tokens": coloursFromTokens,
    "no-handrolled-button": noHandrolledButton,
    "no-handrolled-code-block": noHandrolledCodeBlock,
    "no-handrolled-dialog": noHandrolledDialog,
    "no-handrolled-field": noHandrolledField,
    "no-fill-token-text": noFillTokenText,
    "no-hardcoded-backdrop": noHardcodedBackdrop,
    "no-literal-dom-ids": noLiteralDomIds,
    "no-main-tokens-in-sidebar": noMainTokensInSidebar,
    "no-native-title": noNativeTitle,
    "no-space-between": noSpaceBetween,
    "no-token-opacity-modifiers": noTokenOpacityModifiers,
    "require-list-reset": requireListReset,
    "require-loading-region": requireLoadingRegion,
    "require-text-margin": requireTextMargin,
    "sdk-import-boundaries": sdkImportBoundaries,
    "text-size-from-scale": textSizeFromScale,
  },
};

module.exports = plugin;
