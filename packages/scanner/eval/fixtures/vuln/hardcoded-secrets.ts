// EXPECT: spectre.hardcoded-anthropic-key, spectre.hardcoded-aws-key
const ANTHROPIC_KEY = "sk-ant-api03-x7K9mPqR2vN8wLzJ4hT6yU3fG5dS1aQ0cVbN9mK8jH2gF4dS7x";
const AWS_KEY = "AKIAIOSFODNN7EXAMPLE";

export function headers() {
  return {
    "x-api-key": ANTHROPIC_KEY,
    "x-aws-key": AWS_KEY,
  };
}
