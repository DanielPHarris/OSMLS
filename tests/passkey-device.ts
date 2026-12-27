/*
 * A phone or computer with a passkey, for tests: it answers what the sign-in library asks as a real
 * one does, with a key of its own, and can be told to say that it did not check the person.
 * Written from the WebAuthn specification; it shares nothing with the library that checks it.
 */
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest();

// Just enough CBOR: small whole numbers either side of zero, bytes, text, and maps of them.
function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
}
function cbor(value: unknown): Buffer {
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value]);
  if (value instanceof Map) return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
  throw new Error("not encoded here");
}

type Asked = { challenge: string; rp?: { id?: string }; rpId?: string; user?: { id: string } };

export class Device {
  private readonly key: { privateKey: KeyObject; publicKey: KeyObject } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  readonly id = randomBytes(16);
  private userHandle = "";
  private count = 0;
  /** Whether it checks the person's face, fingerprint or PIN before answering. One that does not must be refused. */
  checksThePerson = true;

  constructor(
    private readonly origin: string,
    /** Kept in the member's Apple or Google account, as most are. */
    private readonly synced = true,
  ) {}

  private data(rpId: string, attested?: Buffer) {
    const flags = 0x01 | (this.checksThePerson ? 0x04 : 0) | (this.synced ? 0x18 : 0) | (attested ? 0x40 : 0);
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.count);
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), counter, attested ?? Buffer.alloc(0)]);
  }
  private client(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }

  /** Its answer when asked to make a passkey. */
  make(asked: Asked) {
    const jwk = this.key.publicKey.export({ format: "jwk" });
    const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]));
    const length = Buffer.alloc(2);
    length.writeUInt16BE(this.id.length);
    const authData = this.data(asked.rp!.id!, Buffer.concat([Buffer.alloc(16), length, this.id, cose]));
    this.userHandle = asked.user!.id;
    return {
      id: b64(this.id),
      rawId: b64(this.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(this.client("webauthn.create", asked.challenge)),
        attestationObject: b64(cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]))),
        transports: ["internal"],
      },
    };
  }

  /** Its answer when asked to sign in. */
  answer(asked: Asked) {
    this.count += 1;
    const authData = this.data(asked.rpId!);
    const clientData = this.client("webauthn.get", asked.challenge);
    const signature = createSign("sha256").update(Buffer.concat([authData, sha256(clientData)])).sign(this.key.privateKey);
    return {
      id: b64(this.id),
      rawId: b64(this.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: { clientDataJSON: b64(clientData), authenticatorData: b64(authData), signature: b64(signature), userHandle: this.userHandle },
    };
  }
}
