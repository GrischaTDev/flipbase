import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const packagePath = 'node_modules/@opencvjs/worker';
const outputPath = 'node_modules/.flipbase-photo-processing';
const expectedSource = '9e06e66f102e64d573001ce9ce6f834406ae2f590f8cef4af84d9f34bd33c6a4';

// Statische Fassungen der Emscripten-Adapter im oben geprüften npm-Paket.
// Der OpenCV-WASM-Bytecode bleibt beim Kopieren unverändert.
function createJsInvoker(argTypes, isClassMethod, returns) {
  const parameterTypes = argTypes.slice(isClassMethod ? 1 : 2);
  const needsDestructorStack = parameterTypes.some((type) => type.destructorFunction === undefined);
  return (
    _name,
    _bindingError,
    invoke,
    target,
    runDestructors,
    readReturn,
    readThis,
    ...adapters
  ) => {
    const readArguments = adapters.slice(0, argTypes.length - 2);
    const destructors = adapters.slice(readArguments.length);
    return function (...args) {
      const stack = needsDestructorStack ? [] : null;
      const parameters = isClassMethod ? [readThis(stack, this)] : [];
      for (let index = 0; index < readArguments.length; index++) {
        parameters.push(readArguments[index](stack, args[index]));
      }
      const result = invoke(target, ...parameters);
      if (stack) runDestructors(stack);
      else {
        let destructor = 0;
        parameterTypes.forEach((type, index) => {
          if (type.destructorFunction !== null) destructors[destructor++](parameters[index]);
        });
      }
      if (returns) return readReturn(result);
    };
  };
}

function createEmvalInvoker(kind, retType, argTypes, toValue, getProperty, returnValue) {
  return function (handle, methodName, destructorsRef, argsPointer) {
    const args = argTypes.map((type, index) => type.readValueFromPointer(argsPointer + index * 8));
    let result;
    switch (kind) {
      case 0: {
        const callable = toValue(handle);
        result = callable(...args);
        break;
      }
      case 1:
        result = toValue(handle)[getProperty(methodName)](...args);
        break;
      case 2:
        result = Reflect.construct(toValue(handle), args);
        break;
      case 3:
        result = args.at(-1);
        break;
      default:
        throw new Error('Unbekannter Emscripten-Aufruf.');
    }
    if (!retType.isVoid)
      return returnValue(retType.toWireType.bind(retType), destructorsRef, result);
  };
}

const source = await readFile(join(packagePath, 'lib', 'opencv_js.js'), 'utf8');
if (createHash('sha256').update(source).digest('hex') !== expectedSource) {
  throw new Error(
    'Die OpenCV-Browserlaufzeit hat sich geändert. Prüfe die statischen Aufrufadapter.',
  );
}
const wrappedEmval = `var __emval_create_invoker=(argCount,argTypesPtr,kind)=>{
  const [retType,...argTypes]=emval_lookupTypes(argCount,argTypesPtr);
  const invoker=(${createEmvalInvoker})(kind,retType,argTypes,Emval.toValue,getStringOrSymbol,emval_returnValue);
  return emval_addMethodCaller(createNamedFunction('emvalInvoker',invoker));
};`;
const patched = source
  .replace(
    /function createJsInvoker\(.+?(?=function craftInvokerFunction)/s,
    createJsInvoker.toString(),
  )
  .replace(/var __emval_create_invoker=.+?(?=var __emval_get_property)/s, wrappedEmval);
if (/(?:\bnew Function|\beval)\s*\(/.test(patched)) {
  throw new Error('Die OpenCV-Browserlaufzeit enthält einen dynamischen JavaScript-Aufruf.');
}
await mkdir(outputPath, { recursive: true });
await writeFile(join(outputPath, 'opencv_js.js'), patched);
await copyFile(join(packagePath, 'LICENSE'), join(outputPath, 'LICENSE'));
