// 見本の原稿を、投稿されたテーマに当てるときの決まり。投稿のページと、見本の画像づくりの両方で使う。

/** 改訂履歴の列を変えたテーマでも見た目がわかるように、よく使う項目を見本に足す。列を変えていないテーマでは、何も変わらない */
export const fillRevisions = (sample: string): string =>
  sample.replace(/^---\n[^]*?\n---\n/, (head) => {
    let n = 0;
    return head.replace(/^ {4}author: .*$/gm, (line) => `${line}\n    kind: ${n++ ? "変更" : "新規"}\n    place: 全体`);
  });

/** テーマではなく、見本の都合で出る注意。見本にない項目の列は、空のまま見せる */
export const aboutSample = (warning: string): boolean => /^改訂履歴の「[^]*」の列は空になります/.test(warning);
