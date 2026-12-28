// An image a suite can give the model.
// Domain: conformance support.
//
// A valid one, not a signature over arbitrary bytes: the runner reads an
// image's size from its header, and holds back one that is too long for the
// model's provider or whose size it can't read.

/** A PNG of one pixel, in base64. */
export const ONE_PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
