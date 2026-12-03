/* oxlint-disable max-lines -- 命令 DSL 的类型、参数解析与注册表耦合紧密，拆分会破坏单一 API 的阅读体验 */
/**
 * 链式命令注册体系。
 *
 * 设计参考 Fraq.js 的 DX：先通过 `command()` 取得构建器，再链式补充描述、
 * 别名、参数与触发模式，最后用 `execute()` 设置处理函数。
 *
 * @example
 * ```ts
 * const registry = createCommandRegistry<GroupMessageEvent>();
 *
 * registry
 *     .command("echo")
 *     .describe("复读消息")
 *     .alias("复读")
 *     .arg("content", param.greedy().describe("要复读的内容"))
 *     .execute(async (session, { content }) => {
 *         await session.reply(content);
 *     });
 *
 * // 正则中已捕获的参数会从位置参数解析中跳过
 * registry
 *     .command("move", /^move:(?<x>\d+)\s+/u)
 *     .arg("x", param.num())
 *     .arg("y", param.num())
 *     .execute(async (session, { x, y }) => {
 *         await session.reply(`(${x}, ${y})`);
 *     });
 * ```
 */

import type { Sendable } from "qq-official-bot";

const TOKEN_PATTERN = /^\s*(\S+)(?:\s+([\s\S]*))?$/u;
const WHITESPACE_PATTERN = /\s/u;

/**
 * 命令处理函数可用的最小会话协议。QQ 官方 Bot 的消息事件均满足此签名。
 *
 * 回复内容使用上游的 `Sendable`，可以用 `segment.text()`、`segment.image()`
 * 等工厂函数构建文本、消息段或消息段数组。
 */
export type CommandSession = {
    readonly reply: (message: Sendable) => unknown;
};

/** 精确触发词。 */
export type ExactTrigger = {
    readonly type: "exact";
    readonly name: string;
};

/** 正则触发方式。 */
export type RegexTrigger = {
    readonly type: "regex";
    readonly pattern: RegExp;
};

export type CommandTrigger = ExactTrigger | RegexTrigger;

/** 参数解析结果；失败时不包含剩余输入。 */
export type ParamParseResult<T> =
    | {
          readonly success: true;
          readonly value: T;
          readonly rest: string;
      }
    | {
          readonly success: false;
          readonly error: string;
      };

/** 参数解析器的最小结构，便于在命令元信息中保存不同返回类型的参数。 */
export type ParamParser = {
    readonly kind: string;
    readonly description: string | undefined;
    readonly consumesRemainder: boolean;
    readonly parse: (input: string) => ParamParseResult<unknown>;
};

/** `refine()` 的重载：类型守卫可以收缩参数类型。 */
export type ParamRefine<T> = {
    <U extends T>(refinement: (value: T) => value is U): Param<U>;
    (refinement: (value: T) => boolean): Param<T>;
};

/**
 * 命令参数定义。
 *
 * 所有方法都返回新的参数对象，因此同一份基础参数可以被多个命令安全复用。
 */
export type Param<T> = {
    readonly kind: string;
    readonly description: string | undefined;
    readonly consumesRemainder: boolean;
    readonly describe: (description: string) => Param<T>;
    readonly refine: ParamRefine<T>;
    readonly optional: () => Param<T | undefined>;
    readonly parse: (input: string) => ParamParseResult<T>;
};

/** 命令参数表。 */
export type CommandArgs = Record<string, unknown>;

/** 尚未声明任何参数时的参数表类型。 */
export type NoCommandArgs = Record<never, never>;

/** 命令执行上下文中的匹配结果。 */
export type CommandMatch = {
    /** 命中的命令名称。 */
    readonly command: string;
    /** 参与匹配的输入（已去除首尾空白）。 */
    readonly input: string;
    /** 实际命中的触发方式。 */
    readonly trigger: CommandTrigger;
    /** 解析后的参数。 */
    readonly args: CommandArgs;
    /**
     * 正则触发时 `exec()` 的结果；精确触发时为 `undefined`。
     * 可用于读取未声明为参数的命名捕获组或编号捕获组。
     */
    readonly regex: RegExpExecArray | undefined;
};

/** 命令处理函数。 */
export type CommandHandler<
    TSession extends CommandSession,
    TArgs extends CommandArgs,
> = (session: TSession, args: TArgs, match: CommandMatch) => unknown;

/** 用于帮助列表的命令参数元信息。 */
export type CommandArgument = {
    readonly name: string;
    readonly parser: ParamParser;
};

/** 用于帮助列表的命令元信息。 */
export type CommandDescriptor = {
    readonly name: string;
    readonly description: string | undefined;
    readonly aliases: readonly string[];
    readonly triggers: readonly CommandTrigger[];
    readonly args: readonly CommandArgument[];
    readonly hidden: boolean;
    readonly tags: readonly string[];
};

export type CommandOptions = {
    /** 精确触发词是否区分大小写，默认 `true`。 */
    readonly caseSensitive?: boolean;
    readonly description?: string;
    /**
     * 仅使用该正则作为触发方式，此时命令名只用于展示。
     *
     * 等价于 `command(name, pattern)` 的第二个参数。声明参数时，正则中
     * 可以用同名命名捕获组直接提供参数，这些参数会从后续位置参数解析中跳过；
     * 正则匹配后的剩余输入再由其余位置参数消费。
     */
    readonly pattern?: RegExp;
};

export type CommandRegistryOptions = {
    /** 精确触发词是否区分大小写，默认 `true`。 */
    readonly caseSensitive?: boolean;
};

export type ListCommandsOptions = {
    /** 是否包含通过 `hide()` 标记的命令，默认 `false`。 */
    readonly includeHidden?: boolean;
};

type RuntimeHandler<TSession extends CommandSession> = (
    session: TSession,
    args: CommandArgs,
    match: CommandMatch
) => unknown;

type Activation =
    | {
          readonly type: "exact";
          readonly rest: string;
      }
    | {
          readonly type: "regex";
          readonly rest: string;
          readonly regex: RegExpExecArray;
      };

type ParamOptions = {
    readonly description?: string;
    readonly consumesRemainder?: boolean;
};

type ParamParse<T> = (input: string) => ParamParseResult<T>;

type Token = {
    readonly value: string;
    readonly rest: string;
};

type CommandEntry<TSession extends CommandSession> = {
    readonly name: string;
    readonly description: string | undefined;
    readonly aliases: readonly string[];
    readonly triggers: readonly CommandTrigger[];
    readonly args: readonly CommandArgument[];
    readonly hidden: boolean;
    readonly tags: readonly string[];
    readonly executable: boolean;
    readonly match: (input: string) => CommandMatch | undefined;
    readonly run: (session: TSession, match: CommandMatch) => Promise<void>;
};

type FoundCommand<TSession extends CommandSession> = {
    readonly command: CommandEntry<TSession>;
    readonly match: CommandMatch;
};

type ParsedCapture =
    | {
          readonly success: true;
          readonly value: unknown;
      }
    | {
          readonly success: false;
      };

type ParsedArgument =
    | {
          readonly success: true;
          readonly value: unknown;
          readonly rest: string;
      }
    | {
          readonly success: false;
      };

function readToken(input: string): Token | undefined {
    const match = TOKEN_PATTERN.exec(input);
    if (match === null) {
        return undefined;
    }
    return { value: match[1], rest: match[2] ?? "" };
}

function parseString(input: string): ParamParseResult<string> {
    const token = readToken(input);
    if (token === undefined) {
        return { success: false, error: "缺少字符串参数" };
    }
    return { success: true, value: token.value, rest: token.rest };
}

function parseNumber(input: string): ParamParseResult<number> {
    const token = readToken(input);
    if (token === undefined) {
        return { success: false, error: "缺少数字参数" };
    }
    const value = Number(token.value);
    if (!Number.isFinite(value)) {
        return { success: false, error: `"${token.value}" 不是有效数字` };
    }
    return { success: true, value, rest: token.rest };
}

function parseGreedy(input: string): ParamParseResult<string> {
    return { success: true, value: input.trim(), rest: "" };
}

function createLiteralParser<T extends string>(literal: T): ParamParse<T> {
    return (input) => {
        const token = readToken(input);
        if (token === undefined || token.value !== literal) {
            return { success: false, error: `期望字面量 "${literal}"` };
        }
        return { success: true, value: literal, rest: token.rest };
    };
}

function createUnionParser<T extends string>(
    values: readonly T[]
): ParamParse<T> {
    return (input) => {
        const token = readToken(input);
        if (token === undefined) {
            return { success: false, error: "缺少参数" };
        }
        const value = values.find((candidate) => candidate === token.value);
        if (value === undefined) {
            return {
                success: false,
                error: `期望参数为 ${values.join(" / ")} 之一`,
            };
        }
        return { success: true, value, rest: token.rest };
    };
}

function createRegexParser(pattern: RegExp): ParamParse<string> {
    const expression = new RegExp(pattern.source, pattern.flags);
    return (input) => {
        const token = readToken(input);
        if (token === undefined) {
            return { success: false, error: "缺少参数" };
        }
        expression.lastIndex = 0;
        const match = expression.exec(token.value);
        if (match === null || match[0] !== token.value) {
            return {
                success: false,
                error: `"${token.value}" 不匹配 ${expression.source}`,
            };
        }
        return { success: true, value: token.value, rest: token.rest };
    };
}

function assertSingleToken(value: string, label: string): void {
    if (value.trim() === "" || WHITESPACE_PATTERN.test(value)) {
        throw new Error(
            `${label} must not be empty or contain whitespace: "${value}"`
        );
    }
}

function createParam<T>(
    kind: string,
    parse: ParamParse<T>,
    options: ParamOptions = {}
): Param<T> {
    function refine<U extends T>(refinement: (value: T) => boolean): Param<U> {
        return createParam<U>(
            kind,
            (input) => {
                const result = parse(input);
                if (!result.success) {
                    return result;
                }
                if (!refinement(result.value)) {
                    return {
                        success: false,
                        error: `参数 "${kind}" 未通过校验`,
                    };
                }
                return {
                    success: true,
                    value: result.value as U,
                    rest: result.rest,
                };
            },
            options
        );
    }

    return {
        kind,
        description: options.description,
        consumesRemainder: options.consumesRemainder ?? false,
        describe: (description) =>
            createParam(kind, parse, { ...options, description }),
        refine: refine as ParamRefine<T>,
        optional: () =>
            createParam<T | undefined>(
                `${kind}?`,
                (input) =>
                    input.trim() === ""
                        ? { success: true, value: undefined, rest: "" }
                        : parse(input),
                options
            ),
        parse,
    };
}

/**
 * 常用参数解析器。
 *
 * 链式方法：
 * - `describe(text)`：补充帮助信息；
 * - `refine(fn)`：在解析成功后进一步校验，也支持类型守卫；
 * - `optional()`：剩余输入为空时返回 `undefined`。
 */
export const param = {
    /** 匹配一个以空白分隔的字符串。 */
    str: (): Param<string> => createParam("string", parseString),
    /** 匹配一个以空白分隔的数字。 */
    num: (): Param<number> => createParam("number", parseNumber),
    /** 匹配剩余的全部文本，允许为空，只能作为最后一个参数。 */
    greedy: (): Param<string> =>
        createParam("greedy", parseGreedy, { consumesRemainder: true }),
    /** 匹配一个固定字面量。 */
    literal: <T extends string>(value: T): Param<T> => {
        assertSingleToken(value, "Literal value");
        return createParam(`literal(${value})`, createLiteralParser(value));
    },
    /** 匹配给定字面量之一。 */
    union: <T extends string>(...values: T[]): Param<T> => {
        if (values.length === 0) {
            throw new Error("param.union() requires at least one value.");
        }
        for (const value of values) {
            assertSingleToken(value, "Union value");
        }
        return createParam(
            `union(${values.join("|")})`,
            createUnionParser(values)
        );
    },
    /** 匹配一个完整 token 的正则表达式。 */
    regex: (pattern: RegExp): Param<string> =>
        createParam("regex", createRegexParser(pattern)),
};

function matchExactTrigger(
    trigger: ExactTrigger,
    input: string,
    caseSensitive: boolean
): Activation | undefined {
    const token = readToken(input);
    if (token === undefined) {
        return undefined;
    }
    const expected = caseSensitive ? trigger.name : trigger.name.toLowerCase();
    const actual = caseSensitive ? token.value : token.value.toLowerCase();
    if (actual !== expected) {
        return undefined;
    }
    return { type: "exact", rest: token.rest };
}

function matchRegexTrigger(
    trigger: RegexTrigger,
    input: string
): Activation | undefined {
    trigger.pattern.lastIndex = 0;
    const match = trigger.pattern.exec(input);
    if (match === null || match.index !== 0) {
        return undefined;
    }
    return {
        type: "regex",
        rest: input.slice(match[0].length),
        regex: match,
    };
}

function matchTrigger(
    trigger: CommandTrigger,
    input: string,
    caseSensitive: boolean
): Activation | undefined {
    if (trigger.type === "exact") {
        return matchExactTrigger(trigger, input, caseSensitive);
    }
    return matchRegexTrigger(trigger, input);
}

function parseCapturedArgument(
    argument: CommandArgument,
    captured: string | undefined
): ParsedCapture {
    if (captured === undefined) {
        const result = argument.parser.parse("");
        return result.success &&
            result.value === undefined &&
            result.rest.trim() === ""
            ? { success: true, value: undefined }
            : { success: false };
    }

    const result = argument.parser.parse(captured);
    return result.success && result.rest.trim() === ""
        ? { success: true, value: result.value }
        : { success: false };
}

function parsePositionalArgument(
    argument: CommandArgument,
    rest: string
): ParsedArgument {
    const result = argument.parser.parse(rest);
    if (!result.success) {
        return { success: false };
    }
    return { success: true, value: result.value, rest: result.rest };
}

function parseDeclaredArgument(
    argument: CommandArgument,
    rest: string,
    groups: Record<string, string | undefined> | undefined
): ParsedArgument {
    if (groups !== undefined && Object.hasOwn(groups, argument.name)) {
        const captured = parseCapturedArgument(argument, groups[argument.name]);
        return captured.success
            ? { success: true, value: captured.value, rest }
            : { success: false };
    }
    return parsePositionalArgument(argument, rest);
}

function parseArguments(
    args: readonly CommandArgument[],
    activation: Activation
): CommandArgs | undefined {
    const values: CommandArgs = {};
    const groups =
        activation.type === "regex" ? activation.regex.groups : undefined;
    let { rest } = activation;

    for (const argument of args) {
        const result = parseDeclaredArgument(argument, rest, groups);
        if (!result.success) {
            return undefined;
        }
        const { value, rest: nextRest } = result;
        values[argument.name] = value;
        rest = nextRest;
    }

    return rest.trim() === "" ? values : undefined;
}

/**
 * 链式命令构建器。
 *
 * 命令在 `command()` 时即完成注册；只有调用 `execute()` 之后才会参与分发。
 * 未调用 `execute()` 的命令会被注册表静默跳过，避免半成品命令抢占触发词。
 */
export class Command<
    TSession extends CommandSession = CommandSession,
    TArgs extends CommandArgs = NoCommandArgs,
> {
    readonly name: string;
    readonly #caseSensitive: boolean;
    readonly #triggers: CommandTrigger[] = [];
    readonly #aliases: string[] = [];
    readonly #args: CommandArgument[] = [];
    readonly #tags: string[] = [];
    #description: string | undefined;
    #hidden = false;
    #handler: RuntimeHandler<TSession> | undefined;

    constructor(nameOrPattern: string | RegExp, options: CommandOptions = {}) {
        this.#caseSensitive = options.caseSensitive ?? true;
        this.#description = options.description;

        if (typeof nameOrPattern === "string") {
            assertSingleToken(nameOrPattern, "Command name");
            this.name = nameOrPattern;
            if (options.pattern === undefined) {
                this.#triggers.push({ type: "exact", name: nameOrPattern });
            } else {
                this.#addRegexTrigger(options.pattern);
            }
        } else {
            this.name = nameOrPattern.source;
            this.#addRegexTrigger(nameOrPattern);
        }
    }

    get description(): string | undefined {
        return this.#description;
    }

    get aliases(): readonly string[] {
        return this.#aliases;
    }

    get triggers(): readonly CommandTrigger[] {
        return this.#triggers;
    }

    get args(): readonly CommandArgument[] {
        return this.#args;
    }

    get hidden(): boolean {
        return this.#hidden;
    }

    get tags(): readonly string[] {
        return this.#tags;
    }

    get executable(): boolean {
        return this.#handler !== undefined;
    }

    /** 补充命令描述，用于帮助列表。 */
    describe(description: string): this {
        this.#description = description;
        return this;
    }

    /** 添加精确触发别名。 */
    alias(...names: string[]): this {
        for (const name of names) {
            this.#addAlias(name);
        }
        return this;
    }

    /**
     * 添加正则触发方式。
     *
     * 正则从输入开头匹配；命中后，同名命名捕获组直接作为参数值，
     * 其余参数从匹配后的剩余输入继续按顺序解析。
     */
    pattern(pattern: RegExp): this {
        this.#addRegexTrigger(pattern);
        return this;
    }

    /** 在帮助列表中隐藏该命令。 */
    hide(): this {
        this.#hidden = true;
        return this;
    }

    /** 添加分类标签。 */
    tag(...tags: string[]): this {
        for (const tag of tags) {
            if (!this.#tags.includes(tag)) {
                this.#tags.push(tag);
            }
        }
        return this;
    }

    /**
     * 声明一个参数，并据此推断 `execute()` 处理函数的参数类型。
     *
     * 精确触发时，全部参数按声明顺序从触发词之后的剩余输入解析。
     * 正则触发时，正则在开头匹配；如果参数名出现在命名捕获组中，就从
     * 捕获组取出该参数，并跳过它在剩余输入中的位置；其余参数继续从正则
     * 匹配后的剩余输入按顺序解析。
     *
     * 捕获组文本必须被参数解析器完整消费，包含空格的文本请使用 `greedy()`。
     * 整个输入最后必须被完全消费，否则视为不匹配。
     *
     * 如果参数名出现在捕获组中但该组未参与匹配，会以空字符串交给解析器；
     * 因此只有类似 `optional()` 这样对空输入返回 `undefined` 的参数才能
     * 接受缺失的捕获组。参数名完全不在捕获组中时，按位置参数处理。
     *
     * `greedy()` 之后的参数没有意义，因此添加后续参数时会直接抛错。
     */
    arg<K extends string, T>(
        name: K,
        parser: Param<T>
    ): Command<TSession, TArgs & Record<K, T>> {
        if (this.#handler !== undefined) {
            throw new Error(
                `Command "${this.name}" cannot add arguments after execute().`
            );
        }
        if (name.trim() === "") {
            throw new Error("Command argument name must not be empty.");
        }
        if (this.#args.some((argument) => argument.name === name)) {
            throw new Error(
                `Command "${this.name}" already has an argument named "${name}".`
            );
        }
        if (this.#args.some((argument) => argument.parser.consumesRemainder)) {
            throw new Error(
                `Command "${this.name}" cannot add arguments after a greedy parameter.`
            );
        }

        this.#args.push({ name, parser });
        return this as unknown as Command<TSession, TArgs & Record<K, T>>;
    }

    /** 设置处理函数。命令在执行该方法后才会参与分发。 */
    execute(handler: CommandHandler<TSession, TArgs>): this {
        if (this.#handler !== undefined) {
            throw new Error(
                `Command "${this.name}" already has an execute handler.`
            );
        }
        this.#handler = (session, args, match) =>
            handler(session, args as TArgs, match);
        return this;
    }

    /** 尝试匹配输入，但不执行处理函数。 */
    match(input: string): CommandMatch | undefined {
        const source = input.trim();
        if (source === "") {
            return undefined;
        }

        for (const trigger of this.#triggers) {
            const activation = matchTrigger(
                trigger,
                source,
                this.#caseSensitive
            );
            if (activation === undefined) {
                continue;
            }
            const args = parseArguments(this.#args, activation);
            if (args === undefined) {
                continue;
            }
            return {
                command: this.name,
                input: source,
                trigger,
                args,
                regex:
                    activation.type === "regex" ? activation.regex : undefined,
            };
        }

        return undefined;
    }

    /** 执行已匹配的命令。通常由注册表的 `dispatch()` 调用。 */
    async run(session: TSession, match: CommandMatch): Promise<void> {
        if (this.#handler === undefined) {
            throw new Error(`Command "${this.name}" has no execute handler.`);
        }
        await this.#handler(session, match.args, match);
    }

    #addAlias(name: string): void {
        assertSingleToken(name, "Command alias");
        const exists = this.#triggers.some(
            (trigger) => trigger.type === "exact" && trigger.name === name
        );
        if (exists) {
            return;
        }
        this.#aliases.push(name);
        this.#triggers.push({ type: "exact", name });
    }

    #addRegexTrigger(pattern: RegExp): void {
        this.#triggers.push({
            type: "regex",
            pattern: new RegExp(pattern.source, pattern.flags),
        });
    }
}

function findCommand<TSession extends CommandSession>(
    commands: readonly CommandEntry<TSession>[],
    input: string
): FoundCommand<TSession> | undefined {
    for (const command of commands) {
        if (!command.executable) {
            continue;
        }
        const match = command.match(input);
        if (match !== undefined) {
            return { command, match };
        }
    }
    return undefined;
}

function toDescriptor<TSession extends CommandSession>(
    command: CommandEntry<TSession>
): CommandDescriptor {
    return {
        name: command.name,
        description: command.description,
        aliases: [...command.aliases],
        triggers: [...command.triggers],
        args: [...command.args],
        hidden: command.hidden,
        tags: [...command.tags],
    };
}

/**
 * 命令注册表。
 *
 * 按注册顺序尝试命令，命中第一个完整匹配的触发方式与参数模式后立即停止。
 * 处理函数抛出的异常会向上传播，由调用方决定日志与兜底策略。
 */
export type CommandRegistry<TSession extends CommandSession = CommandSession> =
    {
        /** 已注册的命令数量，包含尚未执行 `execute()` 的命令。 */
        readonly size: number;
        /** 创建并注册一个命令构建器。 */
        readonly command: (
            nameOrPattern: string | RegExp,
            pattern?: RegExp
        ) => Command<TSession, NoCommandArgs>;
        /** 只匹配、不执行。 */
        readonly match: (input: string) => CommandMatch | undefined;
        /** 匹配并执行第一个命中的命令；没有命中时返回 `undefined`。 */
        readonly dispatch: (
            input: string,
            session: TSession
        ) => Promise<CommandMatch | undefined>;
        /** 列出可展示的命令元信息。 */
        readonly list: (
            options?: ListCommandsOptions
        ) => readonly CommandDescriptor[];
    };

/**
 * 创建命令注册表。
 *
 * `command(name)` 注册精确触发词，`command(pattern)` 直接注册正则触发，
 * `command(name, pattern)` 则允许为正则命令指定便于帮助列表展示的名称。
 * 为正则命令声明参数时，同名命名捕获组会直接提供对应的参数，其余参数
 * 从正则匹配后的剩余输入按顺序解析。
 */
export function createCommandRegistry<
    TSession extends CommandSession = CommandSession,
>(options: CommandRegistryOptions = {}): CommandRegistry<TSession> {
    const commands: CommandEntry<TSession>[] = [];
    const caseSensitive = options.caseSensitive ?? true;

    return {
        get size(): number {
            return commands.length;
        },
        command: (nameOrPattern, pattern) => {
            const command = new Command<TSession, NoCommandArgs>(
                nameOrPattern,
                {
                    caseSensitive,
                    pattern,
                }
            );
            commands.push(command);
            return command;
        },
        match: (input) => findCommand(commands, input)?.match,
        dispatch: async (input, session) => {
            const found = findCommand(commands, input);
            if (found === undefined) {
                return;
            }
            await found.command.run(session, found.match);
            return found.match;
        },
        list: (listOptions = {}) => {
            const includeHidden = listOptions.includeHidden ?? false;
            return commands
                .filter(
                    (command) =>
                        command.executable && (includeHidden || !command.hidden)
                )
                .map((command) => toDescriptor(command));
        },
    };
}
