import { dlopen, ptr, read, toBuffer } from "bun:ffi";
import { kernel, unsafeStorage } from "./windows-thread-secret-native.ts";

const FILE_ALL_ACCESS = 0x001f01ff;
const PROTECTED_DACL = 0x1004; // SE_DACL_PROTECTED | SE_DACL_PRESENT
const LOCAL_SYSTEM_SID = Buffer.from([1, 1, 0, 0, 0, 0, 0, 5, 18, 0, 0, 0]); // S-1-5-18

const native = () =>
  dlopen("advapi32.dll", {
    EqualSid: { args: ["ptr", "ptr"], returns: "i32" },
    GetAce: { args: ["ptr", "u32", "ptr"], returns: "i32" },
    GetLengthSid: { args: ["ptr"], returns: "u32" },
    GetSecurityDescriptorControl: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
    GetSecurityInfo: {
      args: ["u64", "i32", "u32", "ptr", "ptr", "ptr", "ptr", "ptr"],
      returns: "u32",
    },
    GetTokenInformation: { args: ["u64", "i32", "ptr", "u32", "ptr"], returns: "i32" },
    OpenProcessToken: { args: ["u64", "u32", "ptr"], returns: "i32" },
  });

let library: ReturnType<typeof native> | undefined;
const security = () => (library ??= native()).symbols;

function processUser(): Buffer {
  const tokenOut = Buffer.alloc(8);

  if (!security().OpenProcessToken(kernel().GetCurrentProcess(), 8, ptr(tokenOut))) throw unsafeStorage();
  const token = tokenOut.readBigUInt64LE(0);

  try {
    // TOKEN_USER is a SID pointer and attributes. A SID is at most 68 bytes.
    const information = Buffer.alloc(128);
    const returned = Buffer.alloc(4);

    if (!security().GetTokenInformation(token, 1, ptr(information), information.length, ptr(returned)))
      throw unsafeStorage();

    const sid = information.readBigUInt64LE(0);

    if (!sid) throw unsafeStorage();
    const length = security().GetLengthSid(sid);

    if (length < 8 || length > 68) throw unsafeStorage();

    return Buffer.from(toBuffer(sid, 0, length));
  } finally {
    kernel().CloseHandle(token);
  }
}

function allowAce(sid: Buffer): Buffer {
  const ace = Buffer.alloc(8 + sid.length);
  // ACCESS_ALLOWED_ACE: zero type and flags, explicit FILE_ALL_ACCESS, then the SID.
  ace.writeUInt16LE(ace.length, 2);
  ace.writeUInt32LE(FILE_ALL_ACCESS, 4);
  sid.copy(ace, 8);

  return ace;
}

function descriptor(user: Buffer, principals: readonly Buffer[]): Buffer {
  const entries = Buffer.concat(principals.map(allowAce));
  const aclHeader = Buffer.alloc(8);
  aclHeader[0] = 2; // ACL_REVISION
  aclHeader.writeUInt16LE(aclHeader.length + entries.length, 2);
  aclHeader.writeUInt16LE(principals.length, 4);
  const header = Buffer.alloc(20); // SECURITY_DESCRIPTOR_RELATIVE

  header[0] = 1; // SECURITY_DESCRIPTOR_REVISION
  header.writeUInt16LE(PROTECTED_DACL | 0x8000, 2); // SE_SELF_RELATIVE
  header.writeUInt32LE(header.length, 4); // Owner offset
  header.writeUInt32LE(header.length + user.length, 16); // DACL offset

  return Buffer.concat([header, user, aclHeader, entries]);
}

export class WindowsThreadSecretAcl {
  readonly #user = processUser();
  readonly #principals = this.#user.equals(LOCAL_SYSTEM_SID) ? [this.#user] : [this.#user, LOCAL_SYSTEM_SID];
  readonly #descriptor = descriptor(this.#user, this.#principals);
  readonly attributes = Buffer.alloc(24); // SECURITY_ATTRIBUTES on 64-bit Windows

  constructor() {
    this.attributes.writeUInt32LE(this.attributes.length, 0);
    this.attributes.writeBigUInt64LE(BigInt(ptr(this.#descriptor)), 8);
  }

  verify(handle: bigint): void {
    const ownerOut = Buffer.alloc(8);
    const aclOut = Buffer.alloc(8);
    const descriptorOut = Buffer.alloc(8);

    // SE_FILE_OBJECT; OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION
    if (security().GetSecurityInfo(handle, 1, 5, ptr(ownerOut), null, ptr(aclOut), null, ptr(descriptorOut)))
      throw unsafeStorage();

    const actualDescriptor = descriptorOut.readBigUInt64LE(0);

    try {
      const owner = ownerOut.readBigUInt64LE(0);
      const acl = aclOut.readBigUInt64LE(0);
      const control = Buffer.alloc(2);
      const revision = Buffer.alloc(4);

      if (
        !actualDescriptor ||
        !owner ||
        !acl ||
        !security().EqualSid(owner, ptr(this.#user)) ||
        !security().GetSecurityDescriptorControl(actualDescriptor, ptr(control), ptr(revision)) ||
        (control.readUInt16LE(0) & PROTECTED_DACL) !== PROTECTED_DACL ||
        !this.#matchesAcl(acl)
      )
        throw unsafeStorage();
    } finally {
      if (actualDescriptor) kernel().LocalFree(actualDescriptor);
    }
  }

  #matchesAcl(acl: bigint): boolean {
    const count = read.u16(acl, 4); // ACL.AceCount

    if (count !== this.#principals.length) return false;
    const remaining = new Set(this.#principals);
    const aceOut = Buffer.alloc(8);

    for (let index = 0; index < count; index++) {
      if (!security().GetAce(acl, index, ptr(aceOut))) return false;
      const ace = aceOut.readBigUInt64LE(0);

      if (!ace || read.u16(ace) !== 0 || read.u32(ace, 4) !== FILE_ALL_ACCESS) return false;

      const size = read.u16(ace, 2);
      const sid = ace + 8n;

      const principal = [...remaining].find(
        (candidate) => size === 8 + candidate.length && security().EqualSid(sid, ptr(candidate)),
      );

      if (!principal) return false;
      remaining.delete(principal);
    }

    return remaining.size === 0;
  }
}
