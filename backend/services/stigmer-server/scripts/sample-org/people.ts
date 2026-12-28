// The people file the seeder signs in with, and one API client set per
// person: a Connect transport carrying that person's bearer, so every row
// the API makes is made by the person the record says made it. The file
// maps each record person to an address and a token (made locally by the
// cloud's stack preparation script, on dev by the operator), plus the API's
// address, the scripted model's control address when the stack has one,
// and the provider keys the sample organizations use.
// Domain: development tool (the sample organization).
import { readFileSync, statSync } from "node:fs";

import type { DescService } from "@bufbuild/protobuf";
import { createClient, type Client, type Transport } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";

import { RECORD_MODE, type SeedMode } from "./mode.js";
import { PEOPLE } from "./record/agents.js";

/** One person of the file: their address and a bearer token for them. */
export interface FilePerson {
  readonly email: string;
  readonly token: string;
}

/** The people file, as read. */
export interface PeopleFile {
  readonly api: string;
  readonly fixtures: string;
  readonly providerKeys: Readonly<Record<string, string>>;
  readonly people: Readonly<Record<string, FilePerson>>;
}

/** A people file the seeder will not use, and why. */
export class PeopleFileRefusal extends Error {}

/** Refuses a file that holds a secret and that others may read. */
function ownerOnly(path: string, holds: string): void {
  if ((statSync(path).mode & 0o077) !== 0)
    throw new PeopleFileRefusal(
      `${path} holds ${holds} and is readable by others (mode ${(statSync(path).mode & 0o777).toString(8)}); chmod 600 it`,
    );
}

/** One secret kept in a file readable by its owner only (a database URL), trimmed. */
export function readSecretFile(path: string): string {
  ownerOnly(path, "a secret");
  const value = readFileSync(path, "utf8").trim();
  if (value === "") throw new PeopleFileRefusal(`${path} is empty`);
  return value;
}

/** Reads and checks the people file: every record person present, and the file readable by its owner only. */
export function readPeopleFile(path: string): PeopleFile {
  ownerOnly(path, "tokens");
  const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<PeopleFile>;
  const people = raw.people ?? {};
  const missing = Object.keys(PEOPLE).filter(
    (key) => (people[key]?.token ?? "") === "",
  );
  if (missing.length > 0)
    throw new PeopleFileRefusal(
      `${path} has no token for ${missing.join(", ")}`,
    );
  if ((raw.api ?? "") === "")
    throw new PeopleFileRefusal(`${path} names no API address`);
  return {
    api: raw.api ?? "",
    fixtures: raw.fixtures ?? "",
    providerKeys: raw.providerKeys ?? {},
    people,
  };
}

/** A transport that signs every call as one person. */
export function personTransport(api: string, token: string): Transport {
  return createGrpcTransport({
    baseUrl: api,
    interceptors: [
      (next) => (req) => {
        req.header.set("authorization", `Bearer ${token}`);
        return next(req);
      },
    ],
  });
}

/** Clients per person, made once per service, and the seed's mode every step reads. */
export class Signers {
  private readonly transports = new Map<string, Transport>();

  constructor(
    readonly file: PeopleFile,
    readonly mode: SeedMode = RECORD_MODE,
  ) {}

  /** The client of `service` that calls as the record person `who`. */
  as<S extends DescService>(who: string, service: S): Client<S> {
    let transport = this.transports.get(who);
    if (transport === undefined) {
      const person = this.file.people[who];
      if (person === undefined)
        throw new PeopleFileRefusal(`the people file has no ${who}`);
      transport = personTransport(this.file.api, person.token);
      this.transports.set(who, transport);
    }
    return createClient(service, transport);
  }

  /** The address the file gives the record person `who`. */
  email(who: string): string {
    return this.file.people[who]?.email ?? "";
  }
}
