//@ts-check

'use strict';

const path = require('path');
const CopyPlugin = require('copy-webpack-plugin');
const fs = require('fs');

// Verify that WASM files exist
const wasmPath = path.resolve(__dirname, 'node_modules/web-tree-sitter/web-tree-sitter.wasm');
console.log('WASM file path:', wasmPath);
console.log('WASM file exists:', fs.existsSync(wasmPath));

//@ts-check
/** @typedef {import('webpack').Configuration} WebpackConfig **/

/** @type WebpackConfig */
const extensionConfig = {
  target: 'node', // VS Code extensions run in a Node.js-context 📖 -> https://webpack.js.org/configuration/node/
	mode: 'none', // this leaves the source code as close as possible to the original (when packaging we set this to 'production')

  entry: './src/extension.ts', // the entry point of this extension, 📖 -> https://webpack.js.org/configuration/entry-context/
  output: {
    // the bundle is stored in the 'dist' folder (check package.json), 📖 -> https://webpack.js.org/configuration/output/
    path: path.resolve(__dirname, 'dist'),
    filename: 'extension.js',
    libraryTarget: 'commonjs2'
  },
  externals: {
    vscode: 'commonjs vscode' // the vscode-module is created on-the-fly and must be excluded. Add other modules that cannot be webpack'ed, 📖 -> https://webpack.js.org/configuration/externals/
    // modules added here also need to be added in the .vscodeignore file
  },
  resolve: {
    // support reading TypeScript and JavaScript files, 📖 -> https://github.com/TypeStrong/ts-loader
    extensions: ['.ts', '.js']
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: [
          {
            loader: 'ts-loader'
          }
        ]
      }
    ]
  },
  plugins: [
    new CopyPlugin({
      patterns: [
        // Copy web-tree-sitter.wasm
        {
          from: path.resolve(__dirname, 'node_modules/web-tree-sitter/web-tree-sitter.wasm'),
          to: path.resolve(__dirname, 'dist/tree-sitter.wasm')
        },
        // Copy WASM files from tree-sitter language packages
        {
          from: path.resolve(__dirname, 'node_modules/tree-sitter-javascript'),
          to: path.resolve(__dirname, 'dist/tree-sitter-javascript')
        },
        {
          from: path.resolve(__dirname, 'node_modules/tree-sitter-python'),
          to: path.resolve(__dirname, 'dist/tree-sitter-python')
        },
        {
          from: path.resolve(__dirname, 'node_modules/tree-sitter-java'),
          to: path.resolve(__dirname, 'dist/tree-sitter-java')
        }
      ]
    })
  ],
  devtool: 'nosources-source-map',
  infrastructureLogging: {
    level: "log", // enables logging required for problem matchers
  },
};
module.exports = [ extensionConfig ];