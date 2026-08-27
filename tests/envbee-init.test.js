const dotenv = require("dotenv");
const envbeeInit = require("../lib/envbee-init");
const test = require("ava");
const { ENC_PREFIX } = require("../lib/constants");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

dotenv.config({ path: "test/.env" });

const key = process.env.ENVBEE_API_KEY ?? "MOCK---API-KEY";
const secret = process.env.ENVBEE_API_SECRET ?? "MOCK---API-SECRET";
const apiURL = process.env.ENVBEE_API_URL;
const encKey = process.env["ENVBEE_ENC_SECRET"] ?? "0123456789abcdef0123456789abcdef";

const MISSING_KEY_AND_SECRET = "Missing key and / or secret";

let originalFetch;

function encrypt(encKey, plaintext) {
  if (!encKey || !plaintext) {
    throw new Error("Missing encryption key or plaintext");
  }

  // Derive 32-byte key from encKey using SHA-256
  const key = crypto.createHash("sha256").update(encKey).digest(); // 32 bytes

  // Generate a 12-byte IV (nonce) for AES-GCM
  const iv = crypto.randomBytes(12);

  // Encrypt using AES-256-GCM
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // Concatenate IV + ciphertext + auth tag
  const fullEncrypted = Buffer.concat([iv, encrypted, authTag]);

  // Return with ENC_PREFIX and base64 encoding
  return ENC_PREFIX + fullEncrypted.toString("base64");
}

test.beforeEach(() => {
  originalFetch = global.fetch;
});

test.afterEach(() => {
  global.fetch = originalFetch;
});

test("envbee-init - Missing key and / or secret", function (t) {
  const error1 = t.throws(() => envbeeInit());
  t.like(error1, { message: MISSING_KEY_AND_SECRET });
  const error2 = t.throws(() => envbeeInit({}));
  t.like(error2, { message: MISSING_KEY_AND_SECRET });
  const error3 = t.throws(() => envbeeInit({ key: "key" }));
  t.like(error3, { message: MISSING_KEY_AND_SECRET });
  const error4 = t.throws(() => envbeeInit({ secret: "secret" }));
  t.like(error4, { message: MISSING_KEY_AND_SECRET });
  const error5 = t.throws(() => envbeeInit({ key: null, secret: "secret" }));
  t.like(error5, { message: MISSING_KEY_AND_SECRET });
  const error6 = t.throws(() => envbeeInit({ key: "key", secret: null }));
  t.like(error6, { message: MISSING_KEY_AND_SECRET });
  const error7 = t.throws(() => envbeeInit({ key: null, secret: null }));
  t.like(error7, { message: MISSING_KEY_AND_SECRET });
});

test("envbee-init - Valid parameters", function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });
  t.not(envbee, null);
  t.not(envbee, undefined);
  t.is(typeof envbee, "object");
});

test("envbee-init - Get all variables (invalid credentials)", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret: "INVALID_SECRET" });

  global.fetch = async (_) => {
    return {
    ok: true,
    status: 401,
    json: () =>
      Promise.resolve({
        message: "Authentication failed: incorrect api_key or api_secret"
      })
    };
  };

  await t.throwsAsync(async () => envbee.getVariables(), {
    message: "Authentication failed: incorrect api_key or api_secret"
  });
});

test("envbee-init - Get all variables", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });

  global.fetch = async (_) => {
    return {
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        metadata: { limit: 1, offset: 10, total: 100 },
        data: [
          {
            id: 9999,
            type: "STRING",
            name: "DATABASE_HOST",
            description: "IP address or name of the database server"
          }
        ]
      })
    };
  };

  const { data, metadata } = await envbee.getVariables();

  t.is(typeof metadata.limit, "number");
  t.is(typeof metadata.offset, "number");
  t.is(typeof metadata.total, "number");
  t.true(metadata.total > 0);

  t.true(Array.isArray(data));
  t.true(data.length > 0);

  const [variable1] = data;
  t.is(typeof variable1.name, "string");
  t.is(typeof variable1.id, "number");
});

test("envbee-init - Get all variables (with pagination)", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });

  global.fetch = async (_) => {
    return {
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        metadata: { limit: 1, offset: 10, total: 100 },
        data: [{ name: "VAR1", content: { value: "VALUE1" } }]
      })
    };
  };

  const { data, metadata } = await envbee.getVariables(10, 1);

  t.is(typeof metadata.limit, "number");
  t.is(typeof metadata.offset, "number");
  t.is(typeof metadata.total, "number");
  t.true(metadata.total > 0);

  t.true(Array.isArray(data));
  t.true(data.length > 0);

  const [variable1] = data;
  t.is(typeof variable1.name, "string");
  t.is(typeof variable1.content, "object");

  t.is("VAR1", variable1.name);
  t.is("VALUE1", variable1.content.value);
});

test("envbee-init - Get all variable values", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });

  global.fetch = async (_) => ({
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        metadata: { limit: 2, offset: 0, total: 2 },
        data: [
          { id: 101, variable_id: 1, content: { value: "Value1" } },
          { id: 202, variable_id: 2, content: { value: true } }
        ]
      })
  });

  const { data, metadata } = await envbee.getVariablesValues();
  t.is(metadata.total, 2);
  t.is(data[0].content.value, "Value1");
  t.is(data[1].content.value, true);
});

test("envbee-init - Get variables typed", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });

  global.fetch = async (_) => ({
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        metadata: { limit: 1, offset: 0, total: 1 },
        data: [{ id: 1, type: "STRING", name: "VAR1", description: "desc1" }]
      })
  });

  const result = await envbee.getVariablesTyped();
  t.is(result.data[0].type, envbee.VariableType.STRING);
  t.is(result.data[0].name, "VAR1");
});

test("envbee-init - Get variable value", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });

  global.fetch = async (_) => {
    return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ value: "db.server.prod" })
    };
  };
  const value = await envbee.get("VAR1");

  t.is("db.server.prod", value);
});

test("envbee-init - Get variable value as number", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });

  global.fetch = async (_) => {
    return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ value: 1324 })
    };
  };
  const value = await envbee.get("VAR1324");

  t.is(1324, value);
});

test.serial("envbee-init - Get variable value from cache", async function (t) {
  const uniqueKey = `${key}-cache-${Date.now()}`;
  const envbee = envbeeInit({ apiURL, key: uniqueKey, secret });

  global.fetch = async (_) => {
    return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ value: "db.server.prod" })
    };
  };

  // Invoke the app to store the value in the cache
  {
    const data = await envbee.get("VAR1");
    t.is("db.server.prod", data);
  }

  // Force an error
  global.fetch = async (_) => {
    return {
    ok: true,
    status: 500,
    json: () => Promise.resolve({ message: "Forced error" })
    };
  };

  const envbee2 = envbeeInit({ apiURL, key: uniqueKey, secret });
  const data = await envbee2.get("VAR1");
  t.is("db.server.prod", data);
});

test("envbee-init - Get variables - unexpected status code", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });

  global.fetch = async () => {
    return {
    ok: false,
    status: 404,
    json: () => Promise.resolve({ message: "Not Found" })
    };
  };

  await t.throwsAsync(
    async () => {
    await envbee.getVariables();
    },
    { message: "Not Found" }
  );
});

test("envbee-init - Get variables - fetch throws", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });

  global.fetch = async () => {
    throw new Error("Network error");
  };

  await t.throwsAsync(() => envbee.getVariables(), { message: "Network error" });
});

test("envbee-init - Get encrypted variable value (SECURE_STRING)", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret, encKey });

  const originalValue = "super-secret-password";

  const encrypted = await encrypt(encKey, originalValue);

  global.fetch = async () => {
    return {
    ok: true,
    status: 200,
      json: () =>
        Promise.resolve({
          type: "STRING",
          value: encrypted
        })
    };
  };

  const decrypted = await envbee.get("SECURE_VAR");
  t.is(decrypted, originalValue);
});

test("envbee-init - Get encrypted encrypted by the CLI tool", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret, encKey });

  const originalValue = "super-secret-password";

  const encrypted =
    "envbee:enc:v1:d0ktKfDJB4CIPbRmXfOmVlCU8ZCx4fl/2eZtkjgbqJy3g569ZGDEqnVOP94pDfw2Jg==";

  global.fetch = async () => {
    return {
    ok: true,
    status: 200,
      json: () =>
        Promise.resolve({
          type: "STRING",
          value: encrypted
        })
    };
  };

  const decrypted = await envbee.get("SECURE_VAR");
  t.is(decrypted, originalValue);
});

test("envbee-init - Decryption fails with wrong secret", async function (t) {
  const originalValue = "sensitive-info";
  const encrypted = await encrypt(encKey, originalValue);

  const envbee = envbeeInit({ apiURL, key, secret, encKey: "WRONG_SECRET" });

  global.fetch = async () => {
    return {
    ok: true,
    status: 200,
      json: () =>
        Promise.resolve({
          type: "STRING",
          value: encrypted
        })
    };
  };

  const error = await t.throwsAsync(async () => envbee.get("SECURE_VAR"));
  t.regex(error.message, /decrypt/i);
});

test("envbee-init - Get encrypted variable from cache", async function (t) {
  const uniqueKey = `${key}-enc-cache-${Date.now()}`;
  const envbee = envbeeInit({ apiURL, key: uniqueKey, secret, encKey });

  const originalValue = "cached-secret";
  const encrypted = await encrypt(encKey, originalValue);

  global.fetch = async () => {
    return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ type: "SECURE_STRING", value: encrypted })
    };
  };

  const val1 = await envbee.get("SECURE_CACHED_VAR");
  t.is(val1, originalValue);

  global.fetch = async () => {
    throw new Error("Should not reach fetch again");
  };

  const val2 = await envbee.get("SECURE_CACHED_VAR");
  t.is(val2, originalValue);
});

test.serial("envbee-init - Fill env vars", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret });

  process.env.FILL_VAR1 = "";
  process.env.FILL_VAR2 = "";

  global.fetch = async (url) => {
    if (url.includes("/v1/variables-values")) {
      return {
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            metadata: { limit: 2, offset: 0, total: 2 },
            data: [
              { id: 101, variable_id: 1, content: { value: "Value1" } },
              { id: 202, variable_id: 2, content: { value: true } }
            ]
          })
      };
    }

    return {
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          metadata: { limit: 2, offset: 0, total: 2 },
          data: [
            { id: 1, type: "STRING", name: "FILL_VAR1", description: null },
            { id: 2, type: "BOOLEAN", name: "FILL_VAR2", description: null }
          ]
        })
    };
  };

  await envbee.fillEnvVars();
  t.is(process.env.FILL_VAR1, "Value1");
  t.is(process.env.FILL_VAR2, "true");

  delete process.env.FILL_VAR1;
  delete process.env.FILL_VAR2;
});

test.serial("envbee-init - Fill env vars using cache fallback", async function (t) {
  const uniqueKey = `${key}-fill-cache-${Date.now()}`;
  const envbee = envbeeInit({ apiURL, key: uniqueKey, secret });
  const envbeeFallback = envbeeInit({ apiURL, key: uniqueKey, secret });

  process.env.CACHE_FILL_VAR1 = "";
  process.env.CACHE_FILL_VAR2 = "";

  global.fetch = async (url) => {
    if (url.includes("/v1/variables-values-by-name/CACHE_FILL_VAR1/content")) {
      return {
        ok: true,
        status: 200,
        json: () => Promise.resolve({ value: "ValueFromCache1" })
      };
    }
    if (url.includes("/v1/variables-values-by-name/CACHE_FILL_VAR2/content")) {
      return {
        ok: true,
        status: 200,
        json: () => Promise.resolve({ value: true })
      };
    }
    return {
      ok: true,
      status: 500,
      json: () => Promise.resolve({ message: "Forced error" })
    };
  };

  await envbee.get("CACHE_FILL_VAR1");
  await envbee.get("CACHE_FILL_VAR2");

  await envbeeFallback.fillEnvVars();
  t.is(process.env.CACHE_FILL_VAR1, "ValueFromCache1");
  t.is(process.env.CACHE_FILL_VAR2, "true");

  delete process.env.CACHE_FILL_VAR1;
  delete process.env.CACHE_FILL_VAR2;
});


test.serial("envbee-init - Accept custom cache path", async function (t) {
  const uniqueKey = `${key}-custom-path-${Date.now()}`;
  const customCachePath = path.join(os.tmpdir(), `envbee-custom-cache-${Date.now()}`);

  try {
    const envbee = envbeeInit({ apiURL, key: uniqueKey, secret, cachePath: customCachePath });

    global.fetch = async (_) => {
      return {
        ok: true,
        status: 200,
        json: () => Promise.resolve({ value: "ValueWithCustomPath" })
      };
    };

    const data = await envbee.get("CUSTOM_PATH_VAR");
    t.is(data, "ValueWithCustomPath");
    t.true(fs.existsSync(customCachePath));
  } finally {
    fs.rmSync(customCachePath, { recursive: true, force: true });
  }
});

test.serial("envbee-init - Falls back to in-memory cache when disk cache is unavailable", async function (t) {
  const uniqueKey = `${key}-memory-fallback-${Date.now()}`;
  const customCachePath = path.join(os.tmpdir(), `envbee-no-write-${Date.now()}`);
  const originalMkdirSync = fs.mkdirSync;

  try {
    fs.mkdirSync = () => {
      throw new Error("EACCES: permission denied");
    };

    const envbee = envbeeInit({ apiURL, key: uniqueKey, secret, cachePath: customCachePath });

    global.fetch = async (_) => {
      return {
        ok: true,
        status: 200,
        json: () => Promise.resolve({ value: "ValueFromMemoryCache" })
      };
    };

    const first = await envbee.get("MEM_CACHE_VAR");
    t.is(first, "ValueFromMemoryCache");

    global.fetch = async (_) => {
      return {
        ok: true,
        status: 500,
        json: () => Promise.resolve({ message: "Forced error" })
      };
    };

    const second = await envbee.get("MEM_CACHE_VAR");
    t.is(second, "ValueFromMemoryCache");
  } finally {
    fs.mkdirSync = originalMkdirSync;
  }
});


test("envbee-init - times out request using timeoutSeconds", async function (t) {
  const envbee = envbeeInit({ apiURL, key, secret, timeoutSeconds: 0.01 });

  global.fetch = async (_) => {
    return await new Promise(() => {});
  };

  await t.throwsAsync(() => envbee.getVariables(), {
    message: /timed out/i
  });
});
