function greet(name) {
    return `Hello, ${name}!`;
}

function calculateSum(a, b) {
    return a + b;
}

function main() {
    const name = "World";
    const greeting = greet(name);
    console.log(greeting);

    const result = calculateSum(5, 3);
    console.log(`Sum: ${result}`);
}

main();
