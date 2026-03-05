function generateCaptcha() {
  const a = Math.floor(Math.random() * 8) + 1;
  const b = Math.floor(Math.random() * 8) + 1;
  return {
    question: `What is ${a} + ${b}?`,
    answer: String(a + b)
  };
}

module.exports = { generateCaptcha };
