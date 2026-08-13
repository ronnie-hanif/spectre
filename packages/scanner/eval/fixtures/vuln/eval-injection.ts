// EXPECT: spectre.eval-user-input
export function runSnippet(userInput: string) {
  return eval(userInput);
}

export function buildHandler(body: string) {
  return new Function("return " + body);
}
