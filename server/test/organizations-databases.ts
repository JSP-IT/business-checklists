import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The databases of the organizations in organizations.test.ts: a file of SQLite for each, made by the app itself. */
export class Databases {
  readonly #data: string;
  readonly #file: string;

  constructor(data: string, file: string) {
    this.#data = data;
    this.#file = file;
  }

  #folder(name: string): string {
    return join(this.#data, name);
  }
  /** What the file of the organization must say of its database. */
  async settings(_name: string): Promise<Record<string, string>> {
    return {};
  }
  async exists(name: string): Promise<boolean> {
    return existsSync(join(this.#folder(name), this.#file));
  }
  /** A backup of a database that nothing uses. */
  async copy(name: string): Promise<void> {
    cpSync(this.#folder(name), `${this.#folder(name)}-copy`, { recursive: true });
  }
  /** Puts the backup in the place of the database, which nothing uses. */
  async restore(name: string): Promise<void> {
    rmSync(this.#folder(name), { recursive: true });
    cpSync(`${this.#folder(name)}-copy`, this.#folder(name), { recursive: true });
  }
  /** Makes the database of an organization that has not started yet unusable. */
  async spoil(name: string): Promise<void> {
    mkdirSync(dirname(this.#folder(name)), { recursive: true });
    writeFileSync(this.#folder(name), '');
  }
  async repair(name: string): Promise<void> {
    rmSync(this.#folder(name));
  }
  async close(): Promise<void> {}
}
