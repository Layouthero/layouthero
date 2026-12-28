// Draws the one page of a PDF with PDFKit and writes its pixels (RGBA, colors weighted by alpha, top row first).
// Used by the tests of the PDF export on macOS: pdfkit-draw <file.pdf> <out.raw> <width> <height> [<px to a pt> <left> <top>]
// Without the last three, the page fills the pixels; with them, it stands at that size, that far from their top left.
// Says on standard output: <pages> <page width in pt> <page height in pt> <text in the file>
import CoreGraphics
import Foundation
import PDFKit

let arguments = CommandLine.arguments
guard arguments.count == 5 || arguments.count == 8, let width = Int(arguments[3]), let height = Int(arguments[4]),
  let document = PDFDocument(url: URL(fileURLWithPath: arguments[1])), let page = document.page(at: 0)
else {
  FileHandle.standardError.write("PDFKit cannot open the file\n".data(using: .utf8)!)
  exit(1)
}
let box = page.bounds(for: .mediaBox)
var pixels = [UInt8](repeating: 0, count: width * height * 4)
pixels.withUnsafeMutableBytes { buffer in
  let context = CGContext(
    data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  if arguments.count == 8, let perPt = Double(arguments[5]), let left = Double(arguments[6]), let top = Double(arguments[7]) {
    context.translateBy(x: CGFloat(left), y: CGFloat(height) - CGFloat(top) - box.height * CGFloat(perPt))
    context.scaleBy(x: CGFloat(perPt), y: CGFloat(perPt))
  } else {
    context.scaleBy(x: CGFloat(width) / box.width, y: CGFloat(height) / box.height)
  }
  page.draw(with: .mediaBox, to: context)
}
try! Data(pixels).write(to: URL(fileURLWithPath: arguments[2]))
let text = (document.string ?? "").replacingOccurrences(of: "\n", with: " ")
print("\(document.pageCount) \(box.width) \(box.height) \(text)")
