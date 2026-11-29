import OpenAI from "openai";
import { groqApiKey, groqModel } from "../../config/config.js";
import logger from "../logger.js";
import { inlineImage } from "./image.js";
import { getSystemPrompt } from "./prompt.js";
import { createTemporalContext, type TemporalContext } from "../temporal-context.service.js";
import { createReasoningFilter, splitReasoning } from "./reasoning.js";
import type {
  AIAttachmentContent,
  AIMessage,
  AIResponse,
  AIToolCall,
  AIToolCallResponse,
  AIToolDefinition,
} from "./types.js";
import { AIProviderError } from "./types.js";

// Groq exposes an OpenAI-compatible endpoint, so the installed SDK is reused
// rather than adding another client library.
const client = new OpenAI({
  apiKey: groqApiKey || "not-configured",
  baseURL: "https://api.groq.com/openai/v1",
  timeout: 30_000,
});

type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

async function toChatMessages(
  messages: AIMessage[],
  attachments: AIAttachmentContent[],
  verifiedPatientContext?: string,
  temporalContext?: TemporalContext,
): Promise<OpenAI.Chat.Completions.ChatCompletionMessageParam[]> {
  const context = temporalContext ?? createTemporalContext();
  const chatMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: getSystemPrompt(verifiedPatientContext, context) },
    ...messages.slice(0, -1).map((m) => ({
      role: m.role,
      content: m.content,
    })),
  ];

  const last = messages[messages.length - 1];
  if (!last) {
    return chatMessages;
  }

  const textAttachments = attachments.filter(
    (a): a is Extract<AIAttachmentContent, { type: "text" }> =>
      a.type === "text",
  );
  const imageAttachments = attachments.filter(
    (a): a is Extract<AIAttachmentContent, { type: "image" }> =>
      a.type === "image",
  );

  // PDFs arrive here already extracted to text by the attachment service —
  // images are never turned into text.
  const extractedText = textAttachments
    .map((a) => `\n\n[Attached document: ${a.label}]\n${a.text}`)
    .join("");

  if (imageAttachments.length === 0) {
    chatMessages.push({
      role: last.role,
      content: last.content + extractedText,
    });
    return chatMessages;
  }

  // Same inlining as Gemini: bytes, not the signed URL, with the MIME type the
  // stored derivative actually has.
  const inlined = await Promise.all(
    imageAttachments.map((a) => inlineImage(a.url, "groq")),
  );

  const parts: ChatContentPart[] = [
    { type: "text", text: last.content + extractedText },
    ...inlined.map(
      (img): ChatContentPart => ({
        type: "image_url",
        image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
      }),
    ),
  ];

  // Images are only ever attached to the user's own turn.
  chatMessages.push({ role: "user", content: parts });
  return chatMessages;
}

function isRetryableStatus(status: number | undefined): boolean {
  if (status === undefined) return true; // network/timeout errors have no status
  if (status === 429) return true;
  if (status >= 500) return true;
  return false;
}

async function generateWithGroq(
  messages: AIMessage[],
  attachments: AIAttachmentContent[] = [],
  verifiedPatientContext?: string,
  temporalContext?: TemporalContext,
): Promise<AIResponse> {
  if (!groqApiKey) throw new AIProviderError("Groq API key is not configured.", "groq", false);
  const startedAt = Date.now();
  const imageCount = attachments.filter((a) => a.type === "image").length;
  try {
    logger.info("Calling Groq API", {
      model: groqModel,
      messageCount: messages.length,
      imageCount,
      documentCount: attachments.filter((a) => a.type === "text").length,
    });

    const prepStartedAt = Date.now();
    const chatMessages = await toChatMessages(
      messages,
      attachments,
      verifiedPatientContext,
      temporalContext,
    );
    const prepMs = Date.now() - prepStartedAt;

    const apiStartedAt = Date.now();
    // reasoning_effort is a Groq extension the OpenAI SDK types don't carry.
    // GROQ_MODEL is a reasoning-capable model, and left to itself it spends
    // most of max_tokens thinking — measured at 904 of 979 completion tokens,
    // which returned finish_reason "length" with an empty or truncated answer.
    // "none" runs it in non-thinking mode: no reasoning is generated at all,
    // so the whole budget goes to the answer.
    //
    // reasoning_format is deliberately not sent alongside it. Verified against
    // the live API: with reasoning_effort "none" the reply carries only
    // role+content and no reasoning field, with or without reasoning_format,
    // so it would be dead configuration. splitReasoning below still guards the
    // content if a future model ever ignores this.
    const params = {
      model: groqModel,
      max_tokens: 1000,
      messages: chatMessages,
      reasoning_effort: "none",
    };
    const response = await client.chat.completions.create(
      params as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
    );
    const apiMs = Date.now() - apiStartedAt;

    const choice = response.choices[0];
    const message = choice?.message as
      | { content?: string | null; reasoning?: string | null }
      | undefined;

    // Sizes and timings only — never the prompt, the URL or the image itself.
    logger.info("Groq API call completed", {
      model: groqModel,
      prepMs,
      apiMs,
      totalMs: Date.now() - startedAt,
      messageCount: messages.length,
      hasImage: imageCount > 0,
      imageCount,
      inputTokens: response.usage?.prompt_tokens,
      outputTokens: response.usage?.completion_tokens,
      totalTokens: response.usage?.total_tokens,
      finishReason: choice?.finish_reason,
    });

    const { text, reasoning, inlineBlocksStripped } = splitReasoning(
      message?.content ?? "",
      message?.reasoning,
    );

    // Reaching this means reasoning_format was not honoured for this model and
    // the answer arrived inline instead. Count only — never the block itself.
    if (inlineBlocksStripped > 0) {
      logger.warn("Stripped inline reasoning from Groq content", {
        model: groqModel,
        inlineBlocksStripped,
      });
    }

    if (!text) {
      throw new AIProviderError(
        "No text content in Groq response",
        "groq",
        false,
      );
    }

    // Lengths only — reasoning content is never logged.
    logger.info("Groq response received successfully", {
      totalMs: Date.now() - startedAt,
      responseChars: text.length,
      reasoningChars: reasoning?.length ?? 0,
    });

    return {
      text,
      reasoning,
      provider: "groq",
      model: response.model,
      usage: {
        inputTokens: response.usage?.prompt_tokens,
        outputTokens: response.usage?.completion_tokens,
      },
      finishReason: choice.finish_reason ?? undefined,
    };
  } catch (error) {
    if (error instanceof AIProviderError) {
      throw error;
    }

    if (error instanceof OpenAI.APIError) {
      logger.error("Groq API error", {
        model: groqModel,
        status: error.status,
        message: error.message,
        failedAfterMs: Date.now() - startedAt,
      });
      throw new AIProviderError(
        error.message,
        "groq",
        isRetryableStatus(error.status),
        error.status,
      );
    }

    // Network failures, aborts/timeouts, etc. — treat as retryable.
    logger.error("Groq request failed", {
      model: groqModel,
      message: error instanceof Error ? error.message : "Unknown error",
      failedAfterMs: Date.now() - startedAt,
    });
    throw new AIProviderError(
      error instanceof Error ? error.message : "Unknown Groq error",
      "groq",
      true,
    );
  }
}

/** Groq's OpenAI-compatible native function-calling adapter. */
async function generateToolCallsWithGroq(
  messages: AIMessage[],
  tools: AIToolDefinition[],
  temporalContext?: TemporalContext,
  patientContext?: string,
): Promise<AIToolCallResponse> {
  if (!groqApiKey) throw new AIProviderError("Groq API key is not configured.", "groq", false);
  const startedAt = Date.now();
  try {
    const response = await client.chat.completions.create({
      model: groqModel,
      max_tokens: 600,
      messages: await toChatMessages(messages, [], patientContext, temporalContext),
      tools: tools.map((tool) => ({
        type: "function" as const,
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      })),
      tool_choice: "auto",
      parallel_tool_calls: false,
    } as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming);
    const message = response.choices[0]?.message;
    const toolCalls: AIToolCall[] = (message?.tool_calls ?? []).flatMap((call) => {
      if (call.type !== "function") return [];
      try {
        const value = JSON.parse(call.function.arguments);
        return [{
          id: call.id,
          name: call.function.name,
          arguments: value && typeof value === "object" && !Array.isArray(value)
            ? value as Record<string, unknown>
            : {},
        }];
      } catch {
        return [];
      }
    });
    const { text } = splitReasoning(message?.content ?? "");
    logger.info("Groq function-call response received", {
      model: groqModel,
      toolCount: tools.length,
      callCount: toolCalls.length,
      totalMs: Date.now() - startedAt,
    });
    return { text, toolCalls, provider: "groq", model: response.model };
  } catch (error) {
    if (error instanceof AIProviderError) throw error;
    if (error instanceof OpenAI.APIError) {
      logger.error("Groq function-call API error", {
        model: groqModel,
        status: error.status,
        toolCount: tools.length,
        message: error.message,
        failedAfterMs: Date.now() - startedAt,
      });
      throw new AIProviderError(error.message, "groq", isRetryableStatus(error.status), error.status);
    }
    logger.error("Groq function-call request failed", {
      model: groqModel,
      toolCount: tools.length,
      message: error instanceof Error ? error.message : "unknown",
      failedAfterMs: Date.now() - startedAt,
    });
    throw new AIProviderError(
      error instanceof Error ? error.message : "Unknown Groq function call error",
      "groq",
      true,
    );
  }
}

/**
 * Streaming twin of generateWithGroq: same model, same reasoning_effort
 * "none", same image inlining. Only `delta.content` is yielded — `reasoning`
 * is read solely so it can be counted, never forwarded.
 */
async function* streamWithGroq(
  messages: AIMessage[],
  attachments: AIAttachmentContent[] = [],
  signal?: AbortSignal,
  verifiedPatientContext?: string,
  temporalContext?: TemporalContext,
): AsyncGenerator<string> {
  if (!groqApiKey) throw new AIProviderError("Groq API key is not configured.", "groq", false);
  const startedAt = Date.now();
  const imageCount = attachments.filter((a) => a.type === "image").length;
  const filter = createReasoningFilter();
  let chunks = 0;
  let visibleChars = 0;
  let reasoningChars = 0;
  let firstChunkMs: number | undefined;
  let finishReason: string | undefined;

  try {
    logger.info("Calling Groq streaming API", {
      model: groqModel,
      messageCount: messages.length,
      imageCount,
      documentCount: attachments.filter((a) => a.type === "text").length,
    });

    const prepStartedAt = Date.now();
    const chatMessages = await toChatMessages(
      messages,
      attachments,
      verifiedPatientContext,
      temporalContext,
    );
    const prepMs = Date.now() - prepStartedAt;

    // Same non-thinking configuration as the non-streaming call; see the
    // comment in generateWithGroq for why reasoning_effort is "none".
    const params = {
      model: groqModel,
      max_tokens: 1000,
      messages: chatMessages,
      reasoning_effort: "none",
      stream: true,
    };
    const stream = await client.chat.completions.create(
      params as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
      { signal },
    );

    for await (const chunk of stream) {
      const choice = chunk.choices[0];
      const delta = choice?.delta as
        | { content?: string | null; reasoning?: string | null }
        | undefined;

      finishReason = choice?.finish_reason ?? finishReason;
      reasoningChars += delta?.reasoning?.length ?? 0;

      const text = filter.push(delta?.content ?? "");
      if (!text) continue;

      chunks += 1;
      visibleChars += text.length;
      firstChunkMs ??= Date.now() - startedAt;
      yield text;
    }

    const tail = filter.flush();
    if (tail) {
      chunks += 1;
      visibleChars += tail.length;
      firstChunkMs ??= Date.now() - startedAt;
      yield tail;
    }

    if (filter.inlineBlocksStripped > 0) {
      logger.warn("Stripped inline reasoning from a Groq stream", {
        model: groqModel,
        inlineBlocksStripped: filter.inlineBlocksStripped,
      });
    }

    if (visibleChars === 0) {
      throw new AIProviderError(
        "No text content in Groq stream",
        "groq",
        false,
      );
    }

    // Counts and timings only — reasoning is counted, never logged or sent.
    logger.info("Groq stream completed", {
      model: groqModel,
      prepMs,
      firstChunkMs,
      totalMs: Date.now() - startedAt,
      chunks,
      visibleChars,
      reasoningChars,
      hasImage: imageCount > 0,
      finishReason,
    });
  } catch (error) {
    if (error instanceof AIProviderError) {
      throw error;
    }

    if (error instanceof OpenAI.APIError) {
      logger.error("Groq streaming API error", {
        model: groqModel,
        status: error.status,
        message: error.message,
        chunksBeforeFailure: chunks,
        failedAfterMs: Date.now() - startedAt,
      });
      throw new AIProviderError(
        error.message,
        "groq",
        isRetryableStatus(error.status),
        error.status,
      );
    }

    logger.error("Groq stream failed", {
      model: groqModel,
      message: error instanceof Error ? error.message : "Unknown error",
      chunksBeforeFailure: chunks,
      failedAfterMs: Date.now() - startedAt,
    });
    throw new AIProviderError(
      error instanceof Error ? error.message : "Unknown Groq error",
      "groq",
      true,
    );
  }
}

export { generateWithGroq, generateToolCallsWithGroq, streamWithGroq };
