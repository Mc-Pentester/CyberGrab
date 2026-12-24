import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import { emitKeypressEvents } from "node:readline";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import argon2 from "argon2";
import { Prisma, PrismaClient } from "@prisma/client";

export function normalizeCommerceSlug(value) {
  return value.trim().toLowerCase();
}

export function validateBootstrapInput(input) {
  const commerceName = input.commerceName.trim();
  const commerceSlug = normalizeCommerceSlug(input.commerceSlug);
  const ownerName = input.ownerName.trim();
  const email = input.email.trim().toLowerCase();
  const passwordLength = Array.from(input.password).length;

  if (commerceName.length < 2 || commerceName.length > 120) {
    throw new Error("Le nom du commerce doit contenir entre 2 et 120 caractères.");
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(commerceSlug)) {
    throw new Error("Le slug doit contenir 3 à 63 caractères : lettres minuscules, chiffres et tirets.");
  }
  if (ownerName.length < 2 || ownerName.length > 120) {
    throw new Error("Le nom du propriétaire doit contenir entre 2 et 120 caractères.");
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("L'adresse e-mail du propriétaire est invalide.");
  }
  if (passwordLength < 12 || passwordLength > 128) {
    throw new Error("Le mot de passe doit contenir entre 12 et 128 caractères.");
  }
  if (input.password !== input.passwordConfirmation) {
    throw new Error("Les deux mots de passe ne correspondent pas.");
  }

  return { commerceName, commerceSlug, ownerName, email };
}

function ask(question) {
  const terminal = createInterface({ input: stdin, output: stdout });
  return terminal.question(question).finally(() => terminal.close());
}

function readHidden(question) {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Cette commande exige un terminal interactif pour saisir le mot de passe sans l'afficher.");
  }

  stdout.write(question);
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();

  return new Promise((resolvePromise, rejectPromise) => {
    let value = "";
    const cleanup = () => {
      stdin.off("keypress", onKeypress);
      stdin.setRawMode(false);
      stdout.write("\n");
    };
    const onKeypress = (character, key = {}) => {
      if (key.ctrl && key.name === "c") {
        cleanup();
        rejectPromise(new Error("Opération annulée."));
        return;
      }
      if (key.name === "return" || key.name === "enter") {
        cleanup();
        resolvePromise(value);
        return;
      }
      if (key.name === "backspace" || key.name === "delete") {
        const chars = Array.from(value);
        if (chars.length > 0) {
          chars.pop();
          value = chars.join("");
          stdout.write("\b \b");
        }
        return;
      }
      if (character && !key.ctrl && !key.meta && character >= " ") {
        value += character;
        stdout.write("*");
      }
    };

    stdin.on("keypress", onKeypress);
  });
}

export async function bootstrapFirstCommerce(input, prisma) {
  const normalized = validateBootstrapInput(input);
  const passwordHash = await argon2.hash(input.password, {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });

  return prisma.$transaction(async (tx) => {
    const [commerceCount, userCount] = await Promise.all([
      tx.commerce.count(),
      tx.user.count(),
    ]);
    if (commerceCount !== 0 || userCount !== 0) {
      throw new Error("Initialisation refusée : la base contient déjà des commerces ou des utilisateurs.");
    }

    const commerce = await tx.commerce.create({
      data: { name: normalized.commerceName, slug: normalized.commerceSlug },
    });
    const owner = await tx.user.create({
      data: {
        email: normalized.email,
        passwordHash,
        displayName: normalized.ownerName,
      },
    });
    await tx.membership.create({
      data: { commerceId: commerce.id, userId: owner.id, role: "OWNER", active: true },
    });
    await tx.auditLog.create({
      data: {
        commerceId: commerce.id,
        actorId: owner.id,
        action: "commerce.bootstrap",
        entityType: "commerce",
        entityId: commerce.id,
        metadata: { ownerUserId: owner.id, role: "OWNER" },
      },
    });

    return { commerceId: commerce.id, commerceName: commerce.name, commerceSlug: commerce.slug, ownerEmail: owner.email };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL doit désigner explicitement la base CyberGrab à initialiser.");
  }

  stdout.write("\nInitialisation contrôlée du premier commerce CyberGrab\n");
  stdout.write("ATTENTION : cette opération crée le premier commerce et son compte propriétaire.\n");
  stdout.write("Elle refuse toute base contenant déjà un commerce ou un utilisateur.\n\n");

  const databaseUrl = new URL(process.env.DATABASE_URL);
  const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\\//, ""));
  stdout.write(`Cible PostgreSQL : ${databaseUrl.hostname}:${databaseUrl.port || "5432"}/${databaseName}\n\n`);

  const commerceName = await ask("Nom du commerce : ");
  const commerceSlug = await ask("Identifiant URL (slug) : ");
  const ownerName = await ask("Nom du propriétaire : ");
  const email = await ask("E-mail du propriétaire : ");
  const confirmation = await ask('Pour confirmer la création, tapez exactement INITIALISER : ');
  if (confirmation !== "INITIALISER") {
    throw new Error("Initialisation annulée : confirmation incorrecte.");
  }

  const password = await readHidden("Mot de passe (saisie masquée) : ");
  const passwordConfirmation = await readHidden("Confirmer le mot de passe : ");

  const prisma = new PrismaClient();
  try {
    const result = await bootstrapFirstCommerce(
      { commerceName, commerceSlug, ownerName, email, password, passwordConfirmation },
      prisma,
    );
    stdout.write("\nInitialisation terminée.\n");
    stdout.write(`Commerce : ${result.commerceName} (${result.commerceSlug})\n`);
    stdout.write(`Compte propriétaire : ${result.ownerEmail}\n`);
    stdout.write("Le propriétaire pourra se connecter dès que l’interface /connexion sera déployée.\n");
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Échec de l’initialisation : ${error instanceof Error ? error.message : "erreur inconnue"}`);
    process.exitCode = 1;
  });
}
