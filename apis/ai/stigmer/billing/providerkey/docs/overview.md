A Provider Key is an Organization's own key for a model provider, and Stigmer
Cloud runs every one of the Organization's calls to that provider on it. The
provider bills the Organization directly, on every plan, and Stigmer meters
the calls without charging for them. An Organization holds at most one key
per provider, where `anthropic`, `openai` and `google` each name an API and
any endpoint that speaks it; the key itself never leaves the server, and
every read returns only its provider, its last four characters, and who saved
it and when.

A Provider Key is not a manifest: it is saved, listed and removed through the
methods below, under the same permissions as the Organization's billing. A run
whose model needs a provider the Organization holds no key for is refused
before it starts, with reason `PROVIDER_KEY_REQUIRED`.
[Model provider keys](/docs/guides/integrations/model-provider-keys) walks
through connecting one.
