import { privateRoomPrefix, roomCodeAlphabet, roomCodeLength } from "../../../shared/match";

const maxAttempts = 3;

function createRoomCode() {
  // Skip the bytes past the last whole alphabet, so every letter is equally likely.
  const limit = 256 - 256 % roomCodeAlphabet.length;
  let code = "";
  while (code.length < roomCodeLength) {
    for (const byte of crypto.getRandomValues(new Uint8Array(roomCodeLength))) {
      if (byte < limit && code.length < roomCodeLength) code += roomCodeAlphabet[byte % roomCodeAlphabet.length];
    }
  }
  return code;
}

/** Opens an empty private lobby and returns its code. */
export async function openPrivateRoom(rooms: DurableObjectNamespace, godMode: boolean) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const code = createRoomCode();
    const instance = privateRoomPrefix + code;
    const response = await rooms.get(rooms.idFromName(instance))
      .fetch(`https://room/match/${instance}${godMode ? "?god" : ""}`, { method: "POST" });
    if (response.ok) return code;
  }
}
