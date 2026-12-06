/** 主线程与评分 worker 之间的消息协议。 */

export type ScorerWorkerRequest =
    | {
          readonly type: "init";
          readonly modelDir: string;
      }
    | {
          readonly type: "embed";
          readonly id: number;
          readonly text: string;
      }
    | {
          readonly type: "embedWords";
          readonly id: number;
          readonly words: readonly string[];
      }
    | {
          readonly type: "score";
          readonly id: number;
          readonly text: string;
          readonly target: Float32Array;
      };

export type ScorerWorkerResponse =
    | {
          readonly type: "ready";
      }
    | {
          readonly type: "init-error";
          readonly message: string;
      }
    | {
          readonly type: "result";
          readonly id: number;
          readonly value: Float32Array | number | readonly Float32Array[];
      }
    | {
          readonly type: "failure";
          readonly id: number;
          readonly message: string;
      };
