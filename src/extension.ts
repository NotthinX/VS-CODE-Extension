import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { Parser, Language } from 'web-tree-sitter';

let parser: Parser;
let languages: Map<string, Language> = new Map();

// เก็บ cache
type CallLocation = {
	file: string;
	line: number;
	char: number;
};

type FunctionMap = Map<string, CallLocation[]>;

const functionCalls: FunctionMap = new Map();

async function loadLanguageParsers(wasmBasePath: string) {
	// JavaScript/TypeScript
	try {
		const jsWasmPath = path.join(wasmBasePath, 'tree-sitter-javascript', 'tree-sitter-javascript.wasm');
		console.log('Loading JS parser from:', jsWasmPath);
		const jsLang = await Language.load(jsWasmPath);
		languages.set('javascript', jsLang);
		languages.set('typescript', jsLang); // TypeScript also uses JS parser for basic syntax
		console.log('Loaded JavaScript parser');
	} catch (e) {
		console.warn('Failed to load JavaScript parser:', e);
	}

	// Python
	try {
		const pyWasmPath = path.join(wasmBasePath, 'tree-sitter-python', 'tree-sitter-python.wasm');
		console.log('Loading Python parser from:', pyWasmPath);
		const pyLang = await Language.load(pyWasmPath);
		languages.set('python', pyLang);
		console.log('Loaded Python parser');
	} catch (e) {
		console.warn('Failed to load Python parser:', e);
	}
	console.log("Loaded languages:", Array.from(languages.keys()));

	// Java
	try {
		const javaWasmPath = path.join(wasmBasePath, 'tree-sitter-java', 'tree-sitter-java.wasm');
		console.log('Loading Java parser from:', javaWasmPath);
		const javaLang = await Language.load(javaWasmPath);
		languages.set('java', javaLang);
		console.log('Loaded Java parser');
	} catch (e) {
		console.warn('Failed to load Java parser:', e);
	}
}

export async function activate(context: vscode.ExtensionContext) {
	console.log('CallLens Extension Active');

	const distPath = path.join(context.extensionPath, 'dist');
	console.log('Extension path:', context.extensionPath);
	console.log('Dist path:', distPath);

	await Parser.init({
		locateFile: () => {
			return path.join(distPath, 'tree-sitter.wasm');
		}
	});

	parser = new Parser();

	// Load language parsers from dist folder
	await loadLanguageParsers(distPath);

	const callLensProvider = new CallLensProvider();

	await scanWorkspace(callLensProvider);

	// re-scan when files are opened or saved
	context.subscriptions.push(
		vscode.workspace.onDidOpenTextDocument(async () => {
			await scanWorkspace(callLensProvider);
		})
	);
	context.subscriptions.push(
		vscode.workspace.onDidSaveTextDocument(async () => {
			await scanWorkspace(callLensProvider);
		})
	);

	// CodeLens
	const supportedLanguages = Array.from(languages.keys()).map(lang => ({ language: lang }));
	context.subscriptions.push(
		vscode.languages.registerCodeLensProvider(supportedLanguages, callLensProvider)
	);

	// Hover
	context.subscriptions.push(
		vscode.languages.registerHoverProvider(supportedLanguages, new CallHoverProvider())
	);

	// Command jump
	context.subscriptions.push(
		vscode.commands.registerCommand('callLens.jumpTo', async (uri: vscode.Uri, pos: vscode.Position) => {
			const doc = await vscode.workspace.openTextDocument(uri);
			const editor = await vscode.window.showTextDocument(doc);
			editor.selection = new vscode.Selection(pos, pos);
			editor.revealRange(new vscode.Range(pos, pos));
		})
	);

	// Command show references
	context.subscriptions.push(
		vscode.commands.registerCommand('callLens.showRefs', async (functionName: string, externalCalls?: CallLocation[]) => {
			let calls = externalCalls;
			if (!calls) {
				const allCalls = functionCalls.get(functionName);
				const currentFilePath = vscode.window.activeTextEditor?.document.uri.fsPath;
				calls = allCalls?.filter(call => call.file !== currentFilePath) || [];
			}

			if (!calls || calls.length === 0) {
				vscode.window.showInformationMessage(`No references found for ${functionName}`);
				return;
			}

			const config = vscode.workspace.getConfiguration('callLens');
			const showIcons = config.get('showIcons', true) as boolean;

			const picks = calls.map((call, index) => ({
				label: showIcons ? `$(file-code) ${path.basename(call.file)}` : path.basename(call.file),
				description: `Line ${call.line + 1}, Column ${call.char + 1}`,
				detail: vscode.workspace.asRelativePath(call.file),
				call,
				index
			}));

			const selected = await vscode.window.showQuickPick(picks);
			if (selected) {
				const uri = vscode.Uri.file(selected.call.file);
				const pos = new vscode.Position(selected.call.line, selected.call.char);
				const doc = await vscode.workspace.openTextDocument(uri);
				const editor = await vscode.window.showTextDocument(doc);
				editor.selection = new vscode.Selection(pos, pos);
				editor.revealRange(new vscode.Range(pos, pos));
			}
		})
	);
}

export function deactivate() { }


// Scan workspace
async function scanWorkspace(callLensProvider: CallLensProvider) {
	functionCalls.clear();

	const supportedExtensions = Array.from(languages.keys()).map(lang => {
		switch (lang) {
			case 'javascript': return 'js';
			case 'typescript': return 'ts';
			case 'python': return 'py';
			case 'java': return 'java';
			default: return lang;
		}
	});

	const pattern = `**/*.{${supportedExtensions.join(',')},}`;
	const files = await vscode.workspace.findFiles(pattern, '**/node_modules/**');
	console.log(`Found ${files.length} files: ${files.map(f => f.fsPath).join(', ')}`);

	for (const file of files) {
		const content = fs.readFileSync(file.fsPath, 'utf-8');
		analyzeFunctionCalls(content, file.fsPath);
	}

	callLensProvider.refresh();
	console.log("FunctionCalls size:", functionCalls.size);
}


// Analyze function calls using tree-sitter
function analyzeFunctionCalls(content: string, filePath: string) {
	const ext = path.extname(filePath).slice(1);
	let lang: string;
	switch (ext) {
		case 'js': lang = 'javascript'; break;
		case 'ts': lang = 'typescript'; break;
		case 'py': lang = 'python'; break;
		case 'java': lang = 'java'; break;
		default: return; // Unsupported language
	}

	const language = languages.get(lang);
	if (!language) {
		console.log(`No parser for language: ${lang}`);
		return;
	}

	parser.setLanguage(language);
	const tree = parser.parse(content)!;
	console.log(`Analyzing ${filePath} with ${lang} parser`);
	traverseCallExpressions(tree.rootNode, filePath, content, lang);
	console.log("Using parser for:", lang);
}

function traverseCallExpressions(node: any, filePath: string, text: string, lang: string) {
	if (lang === 'javascript' || lang === 'typescript') {
		if (node.type === 'call_expression') {
			const funcNode = node.childForFieldName('function');
			if (funcNode && funcNode.type === 'identifier') {
				const name = text.slice(funcNode.startIndex, funcNode.endIndex);
				recordFunctionCall(name, node, filePath);
			}
		}
	} else if (lang === 'python') {
		if (node.type === 'call') {
			const funcNode = node.childForFieldName('function');

			if (funcNode) {
				let name = '';

				// 🔹 กรณี foo()
				if (funcNode.type === 'identifier') {
					name = text.slice(funcNode.startIndex, funcNode.endIndex);
				}

				// 🔹 กรณี obj.foo() หรือ module.foo()
				else if (funcNode.type === 'attribute') {
					const attr = funcNode.childForFieldName('attribute');
					if (attr) {
						name = text.slice(attr.startIndex, attr.endIndex);
					}
				}

				if (name) {
					console.log(`Found Python call: ${name} in ${filePath}`);
					recordFunctionCall(name, node, filePath);
				}
			}
		}
	} else if (lang === 'java') {
		if (node.type === 'method_invocation') {
			const nameNode = node.childForFieldName('name');

			if (nameNode) {
				const name = text.slice(nameNode.startIndex, nameNode.endIndex);
				console.log(`Found Java call: ${name} in ${filePath}`);
				recordFunctionCall(name, node, filePath);
			}
		}
	}

	for (const child of node.children) {
		traverseCallExpressions(child, filePath, text, lang);
	}
}

function recordFunctionCall(name: string, node: any, filePath: string) {
	if (!functionCalls.has(name)) {
		functionCalls.set(name, []);
	}
	functionCalls.get(name)!.push({
		file: filePath,
		line: node.startPosition.row,
		char: node.startPosition.column
	});
}


// CodeLens
class CallLensProvider implements vscode.CodeLensProvider {
	private onDidChangeCodeLensesEmitter = new vscode.EventEmitter<void>();
	public readonly onDidChangeCodeLenses = this.onDidChangeCodeLensesEmitter.event;

	public refresh() {
		this.onDidChangeCodeLensesEmitter.fire();
	}

	async provideCodeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
		const lenses: vscode.CodeLens[] = [];
		const text = document.getText();
		const lang = document.languageId;
		const language = languages.get(lang);
		console.log("Language ID:", document.languageId);
		if (!language) {
			console.log(`No parser for document language: ${lang}`);
			return lenses;
		}

		parser.setLanguage(language);
		const tree = parser.parse(text)!;
		const currentFilePath = document.uri.fsPath;
		console.log(`Providing CodeLens for ${currentFilePath}, language: ${lang}`);
		console.log("Language ID:", document.languageId);

		const addLens = (functionName: string, node: any) => {
			const calls = functionCalls.get(functionName) || [];
			const externalCalls = calls.filter(call => call.file !== currentFilePath);
			if (externalCalls.length === 0) {
				return;
			}

			const pos = new vscode.Position(node.startPosition.row, node.startPosition.column);
			lenses.push(new vscode.CodeLens(
				new vscode.Range(pos, pos),
				{
					title: `🔗${externalCalls.length} Call${externalCalls.length !== 1 ? 's' : ''}`,
					command: 'callLens.showRefs',
					arguments: [functionName, externalCalls]
				}
			));
			console.log(`Added CodeLens for ${functionName}: ${externalCalls.length} calls`);
		};

		const visit = (node: any) => {
			if (lang === 'javascript' || lang === 'typescript') {
				if (node.type === 'function_declaration') {
					const nameNode = node.childForFieldName('name');
					if (nameNode && nameNode.type === 'identifier') {
						addLens(text.slice(nameNode.startIndex, nameNode.endIndex), nameNode);
					}
				} else if (node.type === 'variable_declarator') {
					const nameNode = node.child(0);
					const initNode = node.children.find((child: any) =>
						child.type === 'arrow_function' || child.type === 'function' || child.type === 'function_expression'
					);
					if (nameNode && nameNode.type === 'identifier' && initNode) {
						addLens(text.slice(nameNode.startIndex, nameNode.endIndex), nameNode);
					}
				}
			} else if (lang === 'python') {
				if (node.type === 'function_definition') {
					const nameNode = node.childForFieldName('name');
					if (nameNode && nameNode.type === 'identifier') {
						console.log(`Found Python function: ${text.slice(nameNode.startIndex, nameNode.endIndex)}`);
						addLens(text.slice(nameNode.startIndex, nameNode.endIndex), nameNode);
					}
				}
			} else if (lang === 'java') {
				if (node.type === 'method_declaration') {
					const nameNode = node.childForFieldName('name');

					if (nameNode) {
						const functionName = text.slice(nameNode.startIndex, nameNode.endIndex);
						addLens(functionName, nameNode);
					}
				}
			}

			for (const child of node.children) {
				visit(child);
			}
		};

		visit(tree.rootNode);
		console.log(`Total CodeLenses: ${lenses.length}`);
		return lenses;
	}
}


// Hover
class CallHoverProvider implements vscode.HoverProvider {

	provideHover(document: vscode.TextDocument, position: vscode.Position) {
		const wordRange = document.getWordRangeAtPosition(position);
		if (!wordRange) return;

		const word = document.getText(wordRange);
		console.log("Hover word:", word);
		console.log("Available keys:", Array.from(functionCalls.keys()));	

		const allCalls = functionCalls.get(word) || Array.from(functionCalls.entries()).find(([key]) => key.includes(word))?.[1];

		if (!allCalls || allCalls.length === 0) {
			console.log("No calls found for:", word);
			return;
		}

		const currentFilePath = document.uri.fsPath;
		const externalCalls = allCalls;

		const md = new vscode.MarkdownString();
		md.appendMarkdown(`### Called from:\n\n`);

		externalCalls.slice(0, 10).forEach(call => {
			const uri = vscode.Uri.file(call.file);
			const pos = new vscode.Position(call.line, call.char);
			const relPath = vscode.workspace.asRelativePath(call.file);
			md.appendMarkdown(
				`- [${relPath}:${call.line + 1}](command:callLens.jumpTo?${encodeURIComponent(JSON.stringify([uri, pos]))})\n`
			);
		});

		if (externalCalls.length > 10) {
			md.appendMarkdown(`\n... and ${externalCalls.length - 10} more`);
		}

		md.isTrusted = true;
		return new vscode.Hover(md);
	}
}