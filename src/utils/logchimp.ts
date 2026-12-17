import type {
  BoardPrivate,
  CreatePostRequestBody,
  CreatePostResponseBody,
  CreateRoadmapResponseBody,
  GetBoardsResponseBody,
  GetFilterRoadmapsResponseBody,
  UpdatePostEeRequestBody,
  UpdatePostResponseBody,
  UpdateRoadmapRequestBody,
  UpdateRoadmapResponseBody,
} from "@logchimp/sdk";
import { type ApiError, LogchimpClient, LogchimpError } from "@logchimp/sdk";
import { normalizeBaseUrl } from "./http";
import { CliError } from "./types";

function reasonText(err: ApiError): string | undefined {
  const payload = err.payload;
  if ("rawBody" in payload) {
    const text = new TextDecoder().decode(payload.rawBody).trim();
    return text ? text.slice(0, 300) : undefined;
  }
  const body: unknown = payload.body;
  if (
    body !== null &&
    typeof body === "object" &&
    "message" in body &&
    typeof body.message === "string" &&
    body.message
  ) {
    return body.message.slice(0, 300);
  }
  return undefined;
}

/**
 * Translate an SDK failure to the existing `CliError` contract.
 * Anything outside the SDK error family is rethrown untouched.
 * Discriminate on `err.status`/`err.kind`, never on an error arm tag.
 */
function toCliError(err: unknown, write: boolean): never {
  if (!(err instanceof LogchimpError)) throw err;

  const unknownOutcome = write
    ? " Outcome unknown — the request may have reached LogChimp."
    : "";

  switch (err.kind) {
    case "api": {
      const e = err as ApiError;
      if (e.status === 401 || e.status === 403) {
        throw new CliError(`LogChimp token was rejected (${e.status}).`, {
          cause: err,
        });
      }
      if (e.status === 429) {
        throw new CliError(
          "LogChimp request failed (429): rate limited — our quota has been exceeded.",
          { cause: err },
        );
      }
      if (e.status >= 500) {
        throw new CliError(`LogChimp server error (${e.status}).`, {
          cause: err,
        });
      }
      const reason = reasonText(e);
      throw new CliError(
        reason
          ? `${e.method} ${e.uri} failed (${e.status}): ${reason}`
          : `${e.method} ${e.uri} failed (${e.status}).`,
        { cause: err },
      );
    }
    case "decode": {
      const status = (err as { status: number }).status;
      throw new CliError(
        `${err.method} ${err.uri} failed (${status}): unreadable response body.${unknownOutcome}`,
        { cause: err },
      );
    }
    case "connection":
    case "timeout":
      throw new CliError(`${err.message}.${unknownOutcome}`, {
        cause: err,
      });
    case "encode":
    case "auth":
    case "pagination":
      throw new CliError(err.message, { cause: err });
  }
}

/**
 * Minimal LogChimp API client (<host>/api/v1, JWT bearer auth),
 * backed by the `@logchimp/sdk` client.
 */
export class LogChimpClient {
  private token = "";
  readonly apiUrl: string;
  private client: LogchimpClient;

  constructor(siteUrl: string) {
    const base = normalizeBaseUrl(siteUrl);
    this.apiUrl = base.endsWith("/api/v1") ? base : `${base}/api/v1`;
    this.client = this.buildClient();
  }

  private buildClient(): LogchimpClient {
    return new LogchimpClient({
      serverOptions: { baseUrl: this.apiUrl },
      bearerAuth: this.token,
      retry: {
        httpMethodsToRetry: ["GET", "HEAD", "PUT", "OPTIONS", "POST", "PATCH"],
      },
      logging: { level: "off" },
    });
  }

  setToken(token: string) {
    this.token = token;
    this.client = this.buildClient();
  }

  private async run<T>(op: () => Promise<T>, write = false): Promise<T> {
    try {
      return await op();
    } catch (err) {
      toCliError(err, write);
    }
  }

  async login(email: string, password: string): Promise<void> {
    const res = await this.run(() =>
      this.client.auth2.userSignin({ body: { email, password } }),
    );
    const token = res.user?.authToken;
    if (!token)
      throw new CliError("LogChimp login succeeded but no token was returned.");
    this.setToken(token);
  }

  async listBoards(): Promise<GetBoardsResponseBody["boards"]> {
    const res = await this.run(() => this.client.boards.listBoards());
    return res.boards;
  }

  async createBoard(name: string): Promise<BoardPrivate> {
    const res = await this.run(
      () => this.client.boards.createBoard({ body: { name } }),
      true,
    );
    if (!res.board?.boardId)
      throw new CliError(`Could not create board "${name}".`);
    return res.board;
  }

  async createPost(
    input: CreatePostRequestBody,
  ): Promise<CreatePostResponseBody["post"]> {
    const res = await this.run(
      () => this.client.posts.createPost({ body: input }),
      true,
    );
    if (!res.post?.postId)
      throw new CliError(`Could not create post "${input.title}".`);
    return res.post;
  }

  async updatePost(
    input: UpdatePostEeRequestBody,
  ): Promise<UpdatePostResponseBody["post"]> {
    const res = await this.run(
      () => this.client.posts.updatePost({ body: input }),
      true,
    );
    if (!res.post?.postId)
      throw new CliError(`Could not update post "${input.title}".`);
    return res.post;
  }

  async listRoadmaps(): Promise<GetFilterRoadmapsResponseBody["results"]> {
    const res = await this.run(() => this.client.roadmaps.filterRoadmaps());
    return res.results;
  }

  async createRoadmap(input: {
    name: string;
  }): Promise<CreateRoadmapResponseBody["roadmap"]> {
    const res = await this.run(
      () => this.client.roadmaps.createRoadmap({ body: { name: input.name } }),
      true,
    );
    if (!res.roadmap?.id)
      throw new CliError(`Could not create roadmap "${input.name}".`);
    return res.roadmap;
  }

  async updateRoadmap(
    input: UpdateRoadmapRequestBody,
  ): Promise<UpdateRoadmapResponseBody["roadmap"]> {
    const res = await this.run(
      () => this.client.roadmaps.updateRoadmap({ body: input }),
      true,
    );
    if (!res.roadmap?.id)
      throw new CliError(`Could not update roadmap "${input.name}".`);
    return res.roadmap;
  }
}
