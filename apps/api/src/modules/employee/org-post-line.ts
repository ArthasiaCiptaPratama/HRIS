/** Pos di atas `postId` lewat garis atasan, dari yang terdekat; aman bila data terlanjur melingkar. */
export function postsAbove<T extends { id: string; reportsToId: string | null }>(
  posts: ReadonlyMap<string, T>,
  postId: string,
): T[] {
  const line: T[] = [];
  const seen = new Set([postId]);
  let cursor = posts.get(postId)?.reportsToId ?? null;
  while (cursor && !seen.has(cursor)) {
    const post = posts.get(cursor);
    if (!post) break;
    seen.add(cursor);
    line.push(post);
    cursor = post.reportsToId;
  }
  return line;
}
